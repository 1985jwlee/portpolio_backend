// G9 — 목록의 페이지 경계·상태 거르기·응답 모양(L3).
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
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

async function seed(...numbers: number[]) {
	for (const n of numbers) {
		await guestbook.tx((tx) =>
			guestbook.projector.execute(
				tx,
				posted(n, { ownerKey: n === 1 ? "session:me" : "session:other" }),
			),
		);
	}
}

async function list(limit: number, cursor?: string, actorKey?: string) {
	const result = await guestbook.listEntries.execute(actorKey, {
		limit,
		...(cursor !== undefined && { cursor }),
	});
	if (!result.ok) {
		throw result.error;
	}
	return result.value;
}

describe("ListEntries", () => {
	test("limit 과 같은 수면 다음 커서가 없고 하나 더 있으면 있다", async () => {
		await seed(1, 2);
		expect((await list(2)).nextCursor).toBeNull();

		await seed(3);
		expect((await list(2)).nextCursor).not.toBeNull();
	});

	test("페이지 사이에 중복·누락이 없고 새 글부터 나온다", async () => {
		await seed(1, 2, 3, 4, 5);
		const seen: string[] = [];
		let cursor: string | undefined;
		do {
			const page = await list(2, cursor);
			seen.push(...page.items.map((item) => item.id));
			cursor = page.nextCursor ?? undefined;
		} while (cursor !== undefined);
		expect(seen).toEqual([5, 4, 3, 2, 1].map(uuid));
	});

	test("hidden·deleted 는 나오지 않는다", async () => {
		await seed(1, 2, 3);
		await guestbook.query(
			`update guestbook_read.entry_view set status = case entry_id when '${uuid(2)}' then 'hidden' else 'deleted' end where entry_id <> '${uuid(1)}'`,
		);
		expect((await list(20)).items.map((item) => item.id)).toEqual([uuid(1)]);
	});

	test("응답 키는 계약의 12개이고 isMine 은 행위자를 따른다", async () => {
		await seed(1, 2);
		const { items } = await list(20, undefined, "session:me");
		expect(Object.keys(items[0] ?? {}).sort()).toEqual(
			[
				"id",
				"displayName",
				"body",
				"authorKind",
				"status",
				"reactions",
				"myReactions",
				"isMine",
				"canEdit",
				"version",
				"createdAt",
				"updatedAt",
			].sort(),
		);
		expect(items.map((item) => item.isMine)).toEqual([false, true]);
		expect((await list(20)).items.map((item) => item.isMine)).toEqual([
			false,
			false,
		]);
	});
});
