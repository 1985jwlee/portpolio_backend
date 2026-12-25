// G8 — 프로젝터의 재전달·순서·버전과 런북의 내리기 갱신(L3).
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import type { EventEnvelope } from "@pf/kernel";
import {
	type Guestbook,
	posted,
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

const project = (envelope: EventEnvelope) =>
	guestbook.uow.run((tx) => guestbook.projector.execute(tx, envelope));

const rows = () =>
	guestbook.query(
		"select entry_id, body, status, version, content_seq::int, status_seq::int, last_seq::int, author_actor_key from guestbook_read.entry_view order by entry_id",
	);

describe("GuestbookProjector", () => {
	test("무작위 순서로 두 번씩 넣어도 순서대로 한 번 넣은 결과와 같다", async () => {
		const events = [1, 2, 3, 4].map((n) => posted(n));
		for (const event of events) {
			expect((await project(event)).ok).toBe(true);
		}
		const inOrder = await rows();
		expect(inOrder).toHaveLength(4);

		await guestbook.reset();
		for (const n of [3, 1, 4, 3, 2, 4, 1, 2]) {
			expect((await project(posted(n))).ok).toBe(true);
		}
		expect(await rows()).toEqual(inOrder);
	});

	test("재전달은 이미 있는 행의 본문·순번을 바꾸지 않는다", async () => {
		await project(posted(1));
		const before = await rows();
		expect((await project(posted(1, { body: "다른 글", seq: 99 }))).ok).toBe(
			true,
		);
		expect(await rows()).toEqual(before);
	});

	test("모르는 버전과 틀린 payload 는 재시도하지 않는 오류다", async () => {
		const newer = await project(posted(1, { version: 2 }));
		const broken = await project({ ...posted(1), payload: { entryId: "x" } });
		for (const result of [newer, broken]) {
			expect(result.ok).toBe(false);
			expect(!result.ok && result.error.retryable).toBe(false);
		}
		expect(await rows()).toEqual([]);
	});

	test("런북의 갱신으로 내린 글은 목록에서 빠지고 이벤트가 다시 와도 hidden 이다", async () => {
		await project(posted(1));
		await guestbook.query(
			`insert into guestbook.entry (id, display_name, body, status, version, created_at, updated_at) values ('${uuid(1)}', '손님', '글 1', 'visible', 1, now(), now())`,
		);
		await guestbook.admin.begin(async (tx) => {
			await tx.unsafe(
				`update guestbook.entry set status = 'hidden' where id = '${uuid(1)}' and status = 'visible'`,
			);
			await tx.unsafe(
				`update guestbook_read.entry_view set status = 'hidden' where entry_id = '${uuid(1)}'`,
			);
		});

		await project(posted(1));

		const page = await guestbook.listEntries.execute(undefined, { limit: 20 });
		expect(page.ok && page.value.items).toEqual([]);
		expect(await rows()).toMatchObject([{ status: "hidden" }]);
	});
});
