import { describe, expect, test } from "bun:test";
import { renderIssue, renderRecurrenceComment } from "./issue.ts";
import { parseLine } from "./parse.ts";
import { selectCandidates } from "./policy.ts";

const group = (rec: Record<string, unknown>) => {
	const g = selectCandidates(
		[
			parseLine(
				JSON.stringify({
					level: "error",
					app: "api",
					"err.kind": "unexpected",
					...rec,
				}),
			),
		],
		{ minCount: 1, maxIssues: 5 },
	).post[0];
	if (!g) throw new Error("그룹 없음");
	return g;
};

describe("renderIssue", () => {
	test("제목 끝 지문 태그와 본문 끝 표식을 둔다", () => {
		const r = renderIssue(group({ msg: "처리 실패" }));
		if (!r.ok) throw new Error("막힘");
		expect(r.title).toMatch(/^\[ops-log\] api 처리 실패 \[fp:[0-9a-f]{12}\]$/);
		expect(r.body).toMatch(/<!-- ops-log-fp:[0-9a-f]{12} -->$/);
	});
	test("허용 필드 밖 키는 본문에 없다", () => {
		const r = renderIssue(
			group({ msg: "m", userAgent: "UA-MARKER", "req.headers": "H-MARKER" }),
		);
		if (!r.ok) throw new Error("막힘");
		expect(r.body).not.toContain("UA-MARKER");
		expect(r.body).not.toContain("H-MARKER");
	});
	test("잔여 비밀이 있으면 blocked 규칙 이름만 돌려준다", () => {
		// 마스킹이 못 바꾸는 모양 — 키워드 뒤 값이 `;` 로 끊기지 않는 대문자 토큰
		const r = renderIssue(group({ msg: "dsn: Zk9" + "x".repeat(3) }));
		expect(r.ok).toBe(false);
		if (!r.ok) expect(r.blocked).toContain("secret-keyword-value");
	});
	test("재발이면 이전 번호를 적는다", () => {
		const r = renderIssue(group({ msg: "m" }), { recurrenceOf: 7 });
		if (!r.ok) throw new Error("막힘");
		expect(r.body).toContain("재발 — 이전 #7");
	});
});

describe("renderRecurrenceComment", () => {
	test("건수·시각·입력 해시 외 값이 없다", () => {
		const c = renderRecurrenceComment(
			group({ msg: "m", ts: "2026-12-18T10:00:00Z" }),
			{ inputHash8: "0123abcd" },
		);
		expect(c.ok).toBe(true);
		expect(c.body).toBe(
			"발생 갱신 — 건수 1\n처음 2026-12-18T10:00:00Z, 마지막 2026-12-18T10:00:00Z\n\n<!-- ops-log-input:0123abcd -->",
		);
	});
});
