// POST·GET /api/entries 통합 시험(L3) — 실제 Postgres, 실제 어댑터. api 의 DB 연결은 운영 역할(pf_api_rw)로 돈다(G10).
// 워커는 띄우지 않는다 — 목록 읽기 표는 여기서 직접 채운다(끝에서 끝까지는 entry-flow 가 본다).
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import { fileURLToPath } from "node:url";
import { FAULT_POINTS } from "@pf/testkit";
import { ApiHarness } from "../support/api-harness.ts";
import { T0 } from "../support/session-guard-scenarios.ts";
import { adminUrl, ensureManagedRoles } from "./support.ts";

const SETUP_TIMEOUT_MS = 60_000;
const TEST_TIMEOUT_MS = 30_000;
const ORIGIN = "http://localhost:8080";
const HOUR_MS = 60 * 60 * 1000;
const ROLES_JSON = new URL(
	"../../../../packages/db/roles.json",
	import.meta.url,
);
const migrations = (module: string) => ({
	name: module,
	folder: fileURLToPath(
		new URL(`../../../../modules/${module}/migrations`, import.meta.url),
	),
});

setDefaultTimeout(TEST_TIMEOUT_MS);

// 마이그레이션 뒤에 "이 DB 의 새 연결은 api 역할" 을 걸고 그다음에 앱을 띄운다.
const harness = new ApiHarness(adminUrl(), async (created) => {
	const roles: unknown = JSON.parse(await Bun.file(ROLES_JSON).text());
	await created.migrate({
		modules: ["events", "guestbook", "identity"].map(migrations),
		roles,
	});
	const owner = new Bun.SQL(created.db.url());
	const rows = await owner`select current_database() as name`;
	await owner.unsafe(
		`alter database "${rows[0]?.name}" set role = 'pf_api_rw'`,
	);
	await owner.close();
});
/** 확인과 준비에만 쓴다 — 문장마다 `admin` 이 역할을 벗는다. */
let sql: Bun.SQL;
let elapsedHours = 0;

beforeAll(async () => {
	await ensureManagedRoles();
	await harness.setup();
	sql = new Bun.SQL(harness.db.url());
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
	await sql?.close();
	await harness.teardown();
});

beforeEach(async () => {
	harness.faults.clear();
	// 속도 제한 버킷은 프로세스에 남는다 — 시험마다 시계를 크게 앞으로 옮겨 가득 채운다.
	elapsedHours += 48;
	harness.clock.set(new Date(T0.getTime() + elapsedHours * HOUR_MS));
	await admin(async (db) => {
		await db.unsafe(
			"truncate table guestbook.entry, guestbook.request_key, guestbook.write_lock, guestbook_read.entry_view, events.outbox_event, events.trace_step",
		);
	});
});

/** 슈퍼유저로 한 덩어리를 돌린다 — 풀의 어느 연결이 잡히든 역할을 벗는다. */
async function admin<T>(work: (db: Bun.SQL) => Promise<T>): Promise<T> {
	return sql.begin(async (tx) => {
		await tx`set local role none`;
		return work(tx);
	}) as Promise<T>;
}

async function count(table: string): Promise<number> {
	const rows = await admin((db) =>
		db.unsafe(`select count(*)::int as n from ${table}`),
	);
	return rows[0]?.n as number;
}

const WRITTEN = [
	"guestbook.entry",
	"events.outbox_event",
	"events.trace_step",
	"guestbook.request_key",
];
const writtenCounts = () => Promise.all(WRITTEN.map(count));

async function session(): Promise<string> {
	const response = await harness.request(
		new Request("http://localhost/api/me"),
	);
	return (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

function post(
	cookie: string,
	key: string = crypto.randomUUID(),
	body = "안녕하세요",
): Promise<Response> {
	return harness.request(
		new Request("http://localhost/api/entries", {
			method: "POST",
			headers: {
				origin: ORIGIN,
				"content-type": "application/json",
				"idempotency-key": key,
				cookie,
			},
			body: JSON.stringify({ body }),
		}),
	);
}

const get = (path: string, cookie?: string) =>
	harness.request(
		new Request(
			`http://localhost${path}`,
			cookie === undefined ? undefined : { headers: { cookie } },
		),
	);

const codeOf = async (response: Response) =>
	((await response.json()) as { error: { code: string } }).error.code;

const setLock = (locked: boolean, reason: string | null) =>
	admin(
		(db) =>
			db`insert into guestbook.write_lock (id, locked, reason, changed_at, version)
				values (1, ${locked}, ${reason}, now(), 1)
				on conflict (id) do update set locked = ${locked}, reason = ${reason}`,
	);

describe("작성", () => {
	test("201 이고 글·이벤트·단계 2개·멱등 키가 남는다", async () => {
		const response = await post(await session());
		expect(response.status).toBe(201);
		const body = (await response.json()) as {
			entry: { isMine: boolean; body: string };
			traceId: string;
		};
		expect(body.entry).toMatchObject({ isMine: true, body: "안녕하세요" });
		expect(body.traceId).toBe(response.headers.get("x-trace-id") ?? "");
		expect(await writtenCounts()).toEqual([1, 1, 2, 1]);
	});

	for (const point of [
		FAULT_POINTS.OUTBOX_WRITER_BEFORE_APPEND,
		FAULT_POINTS.OUTBOX_WRITER_AFTER_APPEND,
	]) {
		test(`${point} 에서 끊기면 500 이고 아무 행도 남지 않으며 같은 키로 다시 201 이다(G2)`, async () => {
			const cookie = await session();
			const key = crypto.randomUUID();
			harness.faults.failAt(point);
			expect((await post(cookie, key)).status).toBe(500);
			expect(await writtenCounts()).toEqual([0, 0, 0, 0]);
			harness.faults.clear();
			expect((await post(cookie, key)).status).toBe(201);
		});
	}
});

describe("멱등(G3)", () => {
	test("같은 키는 저장한 응답을 다시 내고, 다른 본문은 422 다", async () => {
		const cookie = await session();
		const key = crypto.randomUUID();
		const first = await post(cookie, key);
		const again = await post(cookie, key);
		expect(again.status).toBe(201);
		expect(again.headers.get("idempotency-replayed")).toBe("true");
		expect(first.headers.get("idempotency-replayed")).toBeNull();
		expect(await again.json()).toEqual(await first.json());
		expect((await post(cookie, key, "다른 글")).status).toBe(422);
		expect(await count("guestbook.entry")).toBe(1);
		expect(await count("events.outbox_event")).toBe(1);
	});

	test("첫 요청이 끝나기 전의 같은 키는 409 와 Retry-After: 1 이다", async () => {
		const cookie = await session();
		const key = crypto.randomUUID();
		const gate = harness.faults.delayAt(
			FAULT_POINTS.GUESTBOOK_IDEMPOTENCY_AFTER_RESERVE,
		);
		const first = post(cookie, key);
		await gate.reached;
		try {
			const second = await post(cookie, key);
			expect(second.status).toBe(409);
			expect(second.headers.get("retry-after")).toBe("1");
		} finally {
			gate.release();
		}
		expect((await first).status).toBe(201);
	});

	test("24시간이 지난 키는 새 요청으로 받는다", async () => {
		const cookie = await session();
		const key = crypto.randomUUID();
		await post(cookie, key);
		harness.clock.advance(24 * HOUR_MS);
		expect((await post(cookie, key)).headers.get("idempotency-replayed")).toBe(
			"true",
		);
		harness.clock.advance(1);
		const late = await post(cookie, key);
		expect(late.status).toBe(201);
		expect(late.headers.get("idempotency-replayed")).toBeNull();
		expect(await count("guestbook.entry")).toBe(2);
	});
});

describe("속도 제한(G12·G17)", () => {
	test("6번째는 429 이고 12초 뒤 통과하며 다른 세션은 통과한다", async () => {
		const cookie = await session();
		for (let i = 0; i < 5; i += 1) {
			expect((await post(cookie)).status).toBe(201);
		}
		const blocked = await post(cookie);
		expect(blocked.status).toBe(429);
		expect(blocked.headers.get("retry-after")).toBe("12");
		expect(blocked.headers.get("ratelimit-remaining")).toBe("0");
		expect((await post(await session())).status).toBe(201);
		harness.clock.advance(12_000);
		expect((await post(cookie)).status).toBe(201);
	});

	test("세션 7개가 5건씩 쓰면 31번째가 429 이고 error 로그가 남는다", async () => {
		const logged = harness.logLines.length;
		const statuses: number[] = [];
		for (let s = 0; s < 7; s += 1) {
			const cookie = await session();
			for (let i = 0; i < 5; i += 1) {
				statuses.push((await post(cookie)).status);
			}
		}
		expect(statuses.indexOf(429)).toBe(30);
		expect(await count("guestbook.entry")).toBe(30);
		expect(
			harness.logLines
				.slice(logged)
				.filter((line) => line.includes("site rate limit reached")).length,
		).toBe(5);
	});
});

describe("쓰기 잠금(G11)", () => {
	test("켜면 POST 는 503 과 사유이고 행이 남지 않으며, 읽기는 된다. 끄면 같은 키로 201 이다", async () => {
		const cookie = await session();
		const key = crypto.randomUUID();
		await setLock(true, "점검 중");
		const locked = await post(cookie, key);
		expect(locked.status).toBe(503);
		expect(locked.headers.get("retry-after")).toBe("60");
		expect(await locked.json()).toMatchObject({
			error: { code: "write_locked", details: { reason: "점검 중" } },
		});
		expect(await writtenCounts()).toEqual([0, 0, 0, 0]);
		expect((await get("/api/entries", cookie)).status).toBe(200);
		expect(await (await get("/api/me", cookie)).json()).toMatchObject({
			writeLocked: true,
			writeLockReason: "점검 중",
		});
		await setLock(false, null);
		expect((await post(cookie, key)).status).toBe(201);
		expect(await (await get("/api/me", cookie)).json()).toMatchObject({
			writeLocked: false,
		});
	});

	test("잠금 표를 못 읽으면 /api/me 는 200 잠김이고 POST 는 500 에 저장 0행이다(D16)", async () => {
		const cookie = await session();
		await admin((db) =>
			db.unsafe("revoke select on guestbook.write_lock from pf_api_rw"),
		);
		try {
			const me = await get("/api/me", cookie);
			expect(me.status).toBe(200);
			expect(await me.json()).toMatchObject({ writeLocked: true });
			const failed = await post(cookie);
			expect(failed.status).toBe(500);
			expect(await codeOf(failed)).toBe("internal");
			expect(await writtenCounts()).toEqual([0, 0, 0, 0]);
		} finally {
			await admin((db) =>
				db.unsafe("grant select on guestbook.write_lock to pf_api_rw"),
			);
		}
	});
});

describe("목록", () => {
	test("읽기 표의 보이는 글만 최신순으로 내고 내 글을 표시한다", async () => {
		const cookie = await session();
		const written = (await (await post(cookie)).json()) as {
			entry: Record<string, unknown> & { id: string };
		};
		const owner = await admin(
			(db) => db`select owner_key from events.outbox_event`,
		);
		const mine = written.entry.id;
		const other = "00000000-0000-7000-8000-000000000001";
		const hidden = "00000000-0000-7000-8000-000000000002";
		for (const [id, status, actor] of [
			[mine, "visible", owner[0]?.owner_key],
			[other, "visible", "session:other"],
			[hidden, "hidden", "session:other"],
		]) {
			await admin(
				(db) => db`insert into guestbook_read.entry_view
					(entry_id, display_name, body, status, version, author_kind, author_actor_key,
					 created_at, updated_at, content_seq, status_seq, last_seq)
					values (${id}, '손님', '글', ${status}, 1, 'anonymous', ${actor}, now(), now(), 1, 1, 1)`,
			);
		}
		const page = (await (await get("/api/entries?limit=1", cookie)).json()) as {
			items: (Record<string, unknown> & { id: string })[];
			nextCursor: string;
		};
		expect(page.items.map((item) => item.id)).toEqual([mine]);
		expect(page.items[0]?.isMine).toBe(true);
		expect(Object.keys(page.items[0] ?? {}).sort()).toEqual(
			Object.keys(written.entry).sort(),
		);
		const next = (await (
			await get(`/api/entries?cursor=${page.nextCursor}`)
		).json()) as { items: { id: string; isMine: boolean }[] };
		expect(next).toMatchObject({
			items: [{ id: other, isMine: false }],
			nextCursor: null,
		});
	});
});

describe("역할 권한(G10)", () => {
	/** 그 역할로 문장을 돌리고 SQLSTATE 를 돌려준다. 성공이면 undefined. 쓴 것은 되돌린다. */
	async function stateAs(role: string, statement: string) {
		const rollback = new Error("rollback");
		try {
			await sql.begin(async (tx) => {
				await tx.unsafe(`set local role ${role}`);
				await tx.unsafe(statement);
				throw rollback;
			});
		} catch (error) {
			return error === rollback
				? undefined
				: Reflect.get(error as Error, "errno");
		}
	}

	const INSERT_VIEW = `insert into guestbook_read.entry_view
		(entry_id, display_name, body, status, version, author_kind, created_at, updated_at, content_seq, status_seq, last_seq)
		values ('00000000-0000-7000-8000-000000000009', 'a', 'b', 'visible', 1, 'anonymous', now(), now(), 1, 1, 1)`;

	test("api 는 읽기 표에 쓰지 못한다", async () => {
		expect(await stateAs("pf_api_rw", INSERT_VIEW)).toBe("42501");
	});

	test("worker 는 디스패처·프로젝터·잠금 명령이 쓰는 종류의 문장을 돌릴 수 있다", async () => {
		for (const statement of [
			`${INSERT_VIEW} on conflict do nothing returning entry_id`,
			"select * from events.outbox_event for update skip locked",
			"update events.outbox_event set attempts = attempts",
			"insert into events.trace_step (trace_id, step, at, detail) values (gen_random_uuid(), 'written', now(), '{}')",
			"select * from guestbook.inbox_message for update skip locked",
			"update guestbook.inbox_message set attempts = attempts",
			"select * from guestbook.write_lock for update",
			"insert into guestbook.write_lock (id, locked, changed_at, version) values (1, true, now(), 1)",
			"update guestbook.write_lock set locked = false",
		]) {
			expect([statement, await stateAs("pf_worker_rw", statement)]).toEqual([
				statement,
				undefined,
			]);
		}
	});
});
