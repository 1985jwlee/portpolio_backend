// 글 작성·멱등 저장소·쓰기 잠금의 실제 저장(L3).
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import {
	type IdempotencyScope,
	Idempotent,
	Result,
	TransientError,
} from "@pf/kernel";
import {
	type GuestbookActor,
	PostEntry,
	type PostEntryResult,
	SetWriteLock,
} from "../../src/index";
import {
	type Guestbook,
	SETUP_TIMEOUT_MS,
	startGuestbook,
	uuid,
} from "./harness";

let guestbook: Guestbook;

beforeAll(async () => {
	guestbook = await startGuestbook();
}, SETUP_TIMEOUT_MS);
beforeEach(() => guestbook.reset());
afterAll(() => guestbook.close());

const actor: GuestbookActor = {
	actorKey: `session:${uuid(7)}`,
	sessionId: uuid(7),
	userId: null,
	displayName: "손님-0001",
};
const scope: IdempotencyScope = {
	actorKey: actor.actorKey,
	key: uuid(100),
	requestHash: "hash-a",
};

function post(body: string, target: IdempotencyScope = scope) {
	return new Idempotent({
		runner: guestbook.uow,
		store: guestbook.store,
		body: (tx, who: GuestbookActor, text: string) =>
			guestbook.postEntry.executeIn(tx, who, { body: text, traceId: uuid(9) }),
		encode: (value: PostEntryResult) => ({
			status: 201,
			body: { ...value },
		}),
		name: "guestbook.post_entry",
	}).handle(actor, body, target);
}

const count = async (table: string) =>
	(
		await guestbook.query<{ n: number }>(
			`select count(*)::int as n from ${table}`,
		)
	)[0]?.n;

describe("PostEntry", () => {
	test("글·이벤트를 남기고 같은 키는 재생한다", async () => {
		const first = await post("  안녕  ");
		const second = await post("  안녕  ");

		expect(first.ok && !first.value.replayed).toBe(true);
		expect(second.ok && second.value.replayed).toBe(true);
		expect(second.ok && second.value.response).toEqual(
			first.ok ? first.value.response : (undefined as never),
		);
		expect(
			await guestbook.query(
				"select body, status, version, author_session_id, author_user_id from guestbook.entry",
			),
		).toEqual([
			{
				body: "안녕",
				status: "visible",
				version: 1,
				author_session_id: uuid(7),
				author_user_id: null,
			},
		]);
		expect(guestbook.appended).toMatchObject([
			{
				type: "entry.posted",
				schemaVersion: 1,
				aggregateType: "entry",
				aggregateVersion: 1,
				payload: { body: "안녕", authorKind: "anonymous" },
			},
		]);
		expect(
			await guestbook.query(
				"select jsonb_typeof(response_body) as type, status from guestbook.request_key",
			),
		).toEqual([{ type: "object", status: "done" }]);
	});

	test("같은 키에 다른 요청은 IdempotencyKeyReuseError 다", async () => {
		await post("a");
		const other = await post("b", { ...scope, requestHash: "hash-b" });
		expect(!other.ok && other.error.kind).toBe("IdempotencyKeyReuseError");
	});

	test("24시간이 지난 키는 새 요청이 인수하고 직전에는 재생한다", async () => {
		await post("a");
		guestbook.clock.advance(24 * 60 * 60 * 1000);
		const within = await post("a");
		guestbook.clock.advance(1);
		const after = await post("a");
		expect(within.ok && within.value.replayed).toBe(true);
		expect(after.ok && after.value.replayed).toBe(false);
	});

	test("첫 요청이 2초 넘게 쥐면 둘째는 409 다", async () => {
		const gate = guestbook.faults.delayAt(
			"guestbook.idempotency.after_reserve",
		);
		const first = post("a");
		await gate.reached;
		const second = await post("a");
		gate.release();
		expect(!second.ok && second.error.kind).toBe("RequestInProgressError");
		expect((await first).ok).toBe(true);
	}, 15_000);

	test("본문이 틀리면 아무것도 남지 않는다", async () => {
		const result = await post("   ");
		expect(!result.ok && result.error.kind).toBe("ValidationError");
		expect(await count("guestbook.entry")).toBe(0);
		expect(await count("guestbook.request_key")).toBe(0);
		expect(guestbook.appended).toEqual([]);
	});
});

describe("SetWriteLock", () => {
	const set = (locked: boolean, reason?: string) =>
		guestbook.setWriteLock.execute(undefined, {
			locked,
			...(reason !== undefined && { reason }),
			traceId: uuid(9),
		});

	test("행이 없으면 열림이고, 켜면 글이 막히고 끄면 사유가 지워진다", async () => {
		expect(await guestbook.writeLockState.execute()).toEqual(
			Result.ok({ writeLocked: false }),
		);

		expect(await set(true, "점검")).toEqual(
			Result.ok({ locked: true, version: 1 }),
		);
		const blocked = await post("a");
		expect(!blocked.ok && blocked.error.kind).toBe("WriteLockedError");
		expect(!blocked.ok && blocked.error.details).toEqual({ reason: "점검" });
		expect(await count("guestbook.entry")).toBe(0);
		expect(await count("guestbook.request_key")).toBe(0);
		expect(await guestbook.writeLockState.execute()).toEqual(
			Result.ok({ writeLocked: true, reason: "점검" }),
		);

		expect(await set(false)).toEqual(Result.ok({ locked: false, version: 2 }));
		expect((await post("a")).ok).toBe(true);
		expect(
			await guestbook.query(
				"select locked, reason, changed_by from guestbook.write_lock",
			),
		).toEqual([{ locked: false, reason: null, changed_by: null }]);
		expect(
			await guestbook.query(
				"select action, detail->>'version' as version from events.audit_log order by id",
			),
		).toEqual([
			{ action: "write_lock_changed", version: "1" },
			{ action: "write_lock_changed", version: "2" },
		]);
	});

	test("행이 없을 때 두 설정이 겹쳐도 버전은 서로 다르다", async () => {
		const waitingOnLock = async () =>
			(
				await guestbook.query<{ n: number }>(
					"select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
				)
			)[0]?.n ?? 0;

		// 감사 표를 잠가 앞 명령을 커밋 전에 세운다. 뒤 명령까지 대기에 들어간 뒤 풀어야 두 트랜잭션이 확실히 겹친다.
		const { both } = await guestbook.admin.begin(async (holder) => {
			await holder.unsafe("lock table events.audit_log in exclusive mode");
			const running = Promise.all([set(true, "첫째"), set(true, "둘째")]);
			// UoW 의 lock_timeout(2초)보다 짧아야 한다.
			const deadline = Date.now() + 1_000;
			while ((await waitingOnLock()) < 2) {
				if (Date.now() > deadline) {
					throw new Error("두 설정이 겹치지 않았다");
				}
				await Bun.sleep(10);
			}
			// 배열·프로미스를 그대로 돌려주면 begin 이 커밋 전에 기다려 교착한다.
			return { both: running };
		});

		const versions = (await both).map((r) => r.ok && r.value.version);
		expect(versions.sort()).toEqual([1, 2]);
		expect(
			await guestbook.query(
				"select detail->>'version' as version from events.audit_log order by 1",
			),
		).toEqual([{ version: "1" }, { version: "2" }]);
		expect(
			await guestbook.query("select version from guestbook.write_lock"),
		).toEqual([{ version: 2 }]);
	}, 15_000);

	test("사유는 200자까지다", async () => {
		expect((await set(true, "가".repeat(200))).ok).toBe(true);
		expect((await set(true, "가".repeat(201))).ok).toBe(false);
	});
});

describe("트랜잭션 안의 일시 장애", () => {
	const failure = new TransientError({ message: "주입한 일시 장애" });
	const fail = async (): Promise<never> => {
		throw failure;
	};
	const open = async () => ({ locked: false, reason: null });
	const noop = async () => {};

	const postWith = (
		read: () => Promise<{ locked: boolean; reason: string | null }>,
		add: () => Promise<void>,
	) => {
		const postEntry = new PostEntry({
			locks: { read, set: fail },
			entries: { add },
			outbox: { append: noop },
			ids: { next: () => uuid(1) },
		});
		return guestbook.uow.run((tx) =>
			postEntry.executeIn(tx, actor, { body: "a", traceId: uuid(9) }),
		);
	};

	test.each([
		["잠금 읽기", () => postWith(fail, noop)],
		["글 저장", () => postWith(open, fail)],
		[
			"잠금 설정",
			() =>
				new SetWriteLock({
					uow: guestbook.uow,
					locks: { read: open, set: fail },
					audit: { record: noop },
				}).execute(undefined, { locked: true, traceId: uuid(9) }),
		],
	])(
		"%s 실패는 transient 로 끝나고 같은 오류를 돌려준다",
		async (_name, run) => {
			const result = await run();

			expect(!result.ok && result.error).toBe(failure);
			expect(guestbook.outcomes).toEqual(["transient"]);
		},
	);
});
