import { describe, expect, test } from "bun:test";
import {
	checkBody,
	type Entry,
	limitNotice,
	mergeEntries,
	postEntry,
	relativeTime,
} from "../src/lib/guestbook.ts";
import { serverApi } from "../src/server/api.ts";

const entry = (id: string, body = "안녕"): Entry => ({
	id: id as Entry["id"],
	displayName: "손님",
	body,
	authorKind: "anonymous",
	status: "visible",
	reactions: {},
	myReactions: [],
	isMine: true,
	canEdit: false,
	version: 1,
	createdAt: "2026-12-27T00:00:00.000Z",
	updatedAt: "2026-12-27T00:00:00.000Z",
});

type Answer = () => Response;
const created: Answer = () =>
	Response.json({ entry: entry("1"), traceId: "t" }, { status: 201 });
const failed =
	(status: number, code?: string): Answer =>
	() =>
		Response.json(code === undefined ? {} : { error: { code } }, { status });

/** 답을 차례로 내는 흉내 상류. 마지막 답은 반복한다. */
async function post(
	answers: readonly Answer[],
	mayBeSaved = false,
	sameIdentity = true,
) {
	const keys: (string | null)[] = [];
	let refreshed = 0;
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: (request) => {
			keys.push(request.headers.get("idempotency-key"));
			const answer = answers[Math.min(keys.length, answers.length) - 1];
			return answer === undefined ? created() : answer();
		},
	});
	try {
		const outcome = await postEntry(
			serverApi(`http://127.0.0.1:${server.port}`),
			{ key: "key-1", input: { body: "안녕" } },
			mayBeSaved,
			{
				refreshSession: async () => {
					refreshed += 1;
					return sameIdentity;
				},
				sleep: async () => {},
			},
		);
		return { outcome, keys, refreshed };
	} finally {
		await server.stop(true);
	}
}

describe("postEntry", () => {
	test("201 은 posted", async () => {
		const { outcome, keys } = await post([created]);
		expect(outcome).toEqual({ kind: "posted", entry: entry("1") });
		expect(keys).toEqual(["key-1"]);
	});

	test.each([
		[400, "invalid_display_name"],
		[400, "validation_failed"],
		[403, "origin_mismatch"],
		[422, "idempotency_key_reuse"],
		[429, "rate_limited"],
		[503, "write_locked"],
	])(
		"처음 보낸 %i %s 는 rejected 이고 한 번만 나간다",
		async (status, code) => {
			const { outcome, keys } = await post([failed(status, code)]);
			expect(outcome).toMatchObject({ kind: "rejected", failure: { status } });
			expect(keys).toHaveLength(1);
		},
	);

	test.each([
		["500", failed(500, "internal_error")],
		["본문 없는 503", failed(503)],
		["HTML 502", () => new Response("<html>", { status: 502 })],
		["읽지 못하는 201", () => Response.json({}, { status: 201 })],
	] as const)("%s 는 unknown", async (_name, answer) => {
		expect((await post([answer])).outcome.kind).toBe("unknown");
	});

	test("연결 실패는 unknown", async () => {
		const outcome = await postEntry(
			serverApi("http://127.0.0.1:1"),
			{ key: "k", input: { body: "안녕" } },
			false,
			{ refreshSession: async () => true, sleep: async () => {} },
		);
		expect(outcome.kind).toBe("unknown");
	});

	test("401 은 세션을 받아 같은 키로 한 번만 다시 보낸다", async () => {
		const ok = await post([failed(401, "session_required"), created]);
		expect(ok.outcome.kind).toBe("posted");
		expect(ok.keys).toEqual(["key-1", "key-1"]);
		expect(ok.refreshed).toBe(1);

		const twice = await post([failed(401, "session_required")]);
		expect(twice.outcome.kind).toBe("rejected");
		expect(twice.keys).toHaveLength(2);
	});

	test("로그인이 끝났으면 401 뒤에 다시 보내지 않는다", async () => {
		const { outcome, keys } = await post(
			[failed(401, "session_required"), created],
			false,
			false,
		);
		expect(outcome).toMatchObject({
			kind: "rejected",
			failure: { status: 401, code: "signed_out" },
		});
		expect(keys).toHaveLength(1);
	});

	test("409 는 3번 다시 보낸 뒤 unknown", async () => {
		const { outcome, keys } = await post([failed(409, "request_in_progress")]);
		expect(outcome.kind).toBe("unknown");
		expect(keys).toEqual(["key-1", "key-1", "key-1", "key-1"]);
	});

	test.each([401, 429])(
		"결과를 모를 때의 %i 는 unknown 이고 다시 보내지 않는다",
		async (status) => {
			const { outcome, keys, refreshed } = await post([failed(status)], true);
			expect(outcome.kind).toBe("unknown");
			expect(keys).toHaveLength(1);
			expect(refreshed).toBe(0);
		},
	);

	test("409 뒤의 401 도 unknown", async () => {
		const { outcome, keys } = await post([
			failed(409, "request_in_progress"),
			failed(401, "session_required"),
		]);
		expect(outcome.kind).toBe("unknown");
		expect(keys).toHaveLength(2);
	});

	test("409 뒤의 거절은 앞선 요청의 결과를 모른다고 싣는다", async () => {
		const locked = failed(503, "write_locked");
		const after = await post([failed(409, "request_in_progress"), locked]);
		expect(after.outcome).toMatchObject({
			kind: "rejected",
			mayBeSaved: true,
		});
		expect((await post([locked])).outcome).toMatchObject({
			mayBeSaved: false,
		});
	});

	test("결과를 모를 때도 503 write_locked 는 rejected", async () => {
		const { outcome } = await post([failed(503, "write_locked")], true);
		expect(outcome.kind).toBe("rejected");
	});
});

describe("checkBody", () => {
	test.each([
		["500자", "a".repeat(500), undefined],
		["501자", "a".repeat(501), "too_long"],
		["이모지 500개", "😀".repeat(500), undefined],
		["결합 문자는 NFC 뒤 1자", "e\u0301".repeat(500), undefined],
		["10줄", Array(10).fill("a").join("\n"), undefined],
		["11줄", Array(11).fill("a").join("\n"), "too_many_lines"],
		["공백만", "  \n ", "empty"],
	] as const)("%s", (_name, body, expected) => {
		expect(checkBody(body)).toBe(expected);
	});
});

describe("mergeEntries", () => {
	const page = (...ids: string[]) => ({
		items: ids.map((id) => entry(id)),
		nextCursor: null,
	});

	test("늦은 목록에서도 보낸 글이 남는다", () => {
		expect(
			mergeEntries([entry("3")], [page("2", "1")]).map((e) => e.id as string),
		).toEqual(["3", "2", "1"]);
	});

	test("따라온 뒤에는 조회한 쪽 하나만 남는다", () => {
		const merged = mergeEntries(
			[entry("2", "보낸 것")],
			[{ items: [entry("2", "조회한 것"), entry("1")], nextCursor: null }],
		);
		expect(merged.map((e) => e.body)).toEqual(["조회한 것", "안녕"]);
	});
});

describe("relativeTime", () => {
	const at = "2026-12-27T00:00:00.000Z";
	test("1분 미만과 미래는 undefined", () => {
		expect(relativeTime("ko", at, Date.parse(at) + 59_000)).toBeUndefined();
		expect(relativeTime("ko", at, Date.parse(at) - 600_000)).toBeUndefined();
	});

	test("받은 기준 시각으로 계산한다", () => {
		expect(relativeTime("en", at, Date.parse(at) + 7_200_000)).toBe(
			"2 hours ago",
		);
	});
});

describe("limitNotice (#58)", () => {
	test.each([
		[450, undefined],
		[451, "nearLimit"],
		[500, "nearLimit"],
		[501, "overLimit"],
	] as const)("%i 자는 %s", (count, expected) => {
		expect(limitNotice(count)).toBe(expected);
	});

	test("넘었다는 경계가 checkBody 의 too_long 과 같다", () => {
		expect(checkBody("가".repeat(500))).toBeUndefined();
		expect(checkBody("가".repeat(501))).toBe("too_long");
	});
});
