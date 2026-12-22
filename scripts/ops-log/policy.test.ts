import { describe, expect, test } from "bun:test";
import { parseLine } from "./parse.ts";
import { selectCandidates } from "./policy.ts";

const line = (rec: Record<string, unknown>) => parseLine(JSON.stringify(rec));
const err = (msg: string, extra: Record<string, unknown> = {}) =>
	line({ level: "error", app: "api", msg, "err.kind": "infra", ...extra });
const opts = { minCount: 3, maxIssues: 5 };

describe("selectCandidates", () => {
	test("2회는 등재하지 않고 3회는 등재한다(경계)", () => {
		expect(selectCandidates([err("a"), err("a")], opts).post).toHaveLength(0);
		expect(selectCandidates([err("a"), err("a")], opts).belowMin).toHaveLength(
			1,
		);
		const three = selectCandidates([err("a"), err("a"), err("a")], opts);
		expect(three.post).toHaveLength(1);
		expect(three.post[0]?.count).toBe(3);
	});
	test("치명(unexpected)은 1회로 등재한다", () => {
		expect(
			selectCandidates([err("a", { "err.kind": "unexpected" })], opts).post,
		).toHaveLength(1);
		expect(
			selectCandidates(
				[line({ level: "error", app: "worker", msg: "startup failed" })],
				opts,
			).post,
		).toHaveLength(1);
	});
	test("warn·info·JSON 아닌 줄은 후보가 아니고 세어진다", () => {
		const r = selectCandidates(
			[
				line({ level: "warn", app: "api", msg: "w" }),
				line({ level: "info", app: "api", msg: "i" }),
				parseLine("plain text"),
			],
			opts,
		);
		expect(r.post).toHaveLength(0);
		expect(r.ignored).toEqual({ warn: 1, other: 1, parseSkipped: 1 });
	});
	test("nginx 5xx 만 후보다", () => {
		const n = (status: number) =>
			line({
				ts: "2026-12-18T10:00:00+00:00",
				method: "GET",
				uri: "/x",
				status,
				rid: "r",
			});
		expect(
			selectCandidates([n(502), n(502), n(502), n(404), n(404), n(404)], opts)
				.post,
		).toHaveLength(1);
	});
	test("상한을 넘으면 overflow 로 가고 정렬은 치명→건수→지문 순으로 결정적이다", () => {
		const lines = [
			...Array.from({ length: 4 }, () => err("b")),
			...Array.from({ length: 3 }, () => err("c")),
			err("z", { "err.kind": "unexpected" }),
		];
		const r = selectCandidates(lines, { minCount: 3, maxIssues: 2 });
		expect(r.post.map((g) => g.event.msg)).toEqual(["z", "b"]);
		expect(r.overflow.map((g) => g.event.msg)).toEqual(["c"]);
		expect(
			selectCandidates([...lines].reverse(), {
				minCount: 3,
				maxIssues: 2,
			}).post.map((g) => g.fp),
		).toEqual(r.post.map((g) => g.fp));
	});
	test("처음·마지막 시각을 모은다", () => {
		const t = (ts: string) => err("a", { ts });
		const g = selectCandidates(
			[
				t("2026-12-18T10:00:02Z"),
				t("2026-12-18T10:00:01Z"),
				t("2026-12-18T10:00:03Z"),
			],
			opts,
		).post[0];
		expect([g?.firstTs, g?.lastTs]).toEqual([
			"2026-12-18T10:00:01Z",
			"2026-12-18T10:00:03Z",
		]);
	});
});
