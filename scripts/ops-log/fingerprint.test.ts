import { describe, expect, test } from "bun:test";
import { fingerprintOf } from "./fingerprint.ts";
import { parseLine, toEvent } from "./parse.ts";

const ev = (rec: Record<string, unknown>) => {
	const event = toEvent(parseLine(JSON.stringify(rec)));
	if (event === null) throw new Error("이벤트 아님");
	return event;
};
const base = {
	level: "error",
	app: "api",
	msg: "처리 실패",
	"err.kind": "infra",
};

describe("fingerprintOf", () => {
	test("12자 16진", () => {
		expect(fingerprintOf(ev(base))).toMatch(/^[0-9a-f]{12}$/);
	});
	test("ID·시각만 다른 두 줄은 같은 지문", () => {
		const a = ev({
			...base,
			ts: "2026-12-18T10:00:00.000Z",
			msg: "사용자 123456 처리 실패",
			path: "/api/x/12",
		});
		const b = ev({
			...base,
			ts: "2026-12-19T11:00:00.000Z",
			msg: "사용자 987654 처리 실패",
			path: "/api/x/99",
		});
		expect(fingerprintOf(a)).toBe(fingerprintOf(b));
	});
	test("자릿수가 달라도(12 와 123456) 같은 지문 — BUGFINDER-1", () => {
		const a = ev({ ...base, msg: "user 12 failed", path: "/api/x/12" });
		const b = ev({ ...base, msg: "user 123456 failed", path: "/api/x/123456" });
		expect(fingerprintOf(a)).toBe(fingerprintOf(b));
	});
	test("스택 프레임의 줄 번호 자릿수가 달라도 같은 지문 — BUGFINDER-1", () => {
		const stack = (frame: string) =>
			ev({
				...base,
				"err.kind": "unexpected",
				"err.stack": `Error: x\n    at f (${frame})`,
			});
		expect(fingerprintOf(stack("a.ts:12:5"))).toBe(
			fingerprintOf(stack("a.ts:1234:5")),
		);
	});
	test("같은 uri 의 nginx 502 와 504 는 다른 지문 — BUGFINDER-2", () => {
		const n = (status: number) => {
			const e = toEvent(
				parseLine(
					JSON.stringify({
						ts: "2026-12-18T10:00:00+00:00",
						method: "GET",
						uri: "/x",
						status,
						rid: "r",
					}),
				),
			);
			if (e === null) throw new Error("이벤트 아님");
			return e;
		};
		expect(fingerprintOf(n(502))).not.toBe(fingerprintOf(n(504)));
		expect(fingerprintOf(n(502))).toBe(fingerprintOf(n(502)));
	});
	test("msg 가 다르면 다른 지문", () => {
		expect(fingerprintOf(ev(base))).not.toBe(
			fingerprintOf(ev({ ...base, msg: "다른 실패" })),
		);
	});
	test("비밀 값만 다르면 같은 지문(마스킹 뒤 비교)", () => {
		const a = ev({ ...base, msg: "조회 /cb?code=aaa111 실패" });
		const b = ev({ ...base, msg: "조회 /cb?code=bbb222 실패" });
		expect(fingerprintOf(a)).toBe(fingerprintOf(b));
	});
	test("스택 첫 프레임의 줄·열만 달라도 같은 지문", () => {
		const a = ev({
			...base,
			"err.kind": "unexpected",
			"err.stack": "Error: x\n    at f (a.ts:10:5)",
		});
		const b = ev({
			...base,
			"err.kind": "unexpected",
			"err.stack": "Error: x\n    at f (a.ts:11:9)",
		});
		expect(fingerprintOf(a)).toBe(fingerprintOf(b));
	});
});
