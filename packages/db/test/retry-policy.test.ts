// 직렬화 재시도의 순수 판정(L2) — 지연 구간의 경계와 SQLSTATE 를 찾는 규칙. 재시도 반복문 자체는 integration/unit-of-work.test.ts 가 본다.
import { describe, expect, test } from "bun:test";
import { retryableSqlstate, retryDelayMs } from "../src/unit-of-work.ts";

describe("retryDelayMs — 20~50ms 정수 지터(양 끝 포함)", () => {
	test("난수 0 은 하한 20, 1 직전은 상한 50 이다", () => {
		expect(retryDelayMs(0)).toBe(20);
		expect(retryDelayMs(0.9999999999)).toBe(50);
	});

	test("어느 난수든 20 이상 50 이하의 정수다", () => {
		for (let i = 0; i < 1000; i += 1) {
			const delay = retryDelayMs(i / 1000);
			expect(Number.isInteger(delay)).toBe(true);
			expect(delay).toBeGreaterThanOrEqual(20);
			expect(delay).toBeLessThanOrEqual(50);
		}
	});
});

// Drizzle 은 질의 오류를 감싸 cause 에 드라이버 오류를 둔다 — 실제 모양을 흉내 낸다.
function wrapped(errno: unknown): Error {
	return new Error("Failed query", {
		cause: Object.assign(new Error("pg"), {
			errno,
			code: "ERR_POSTGRES_SERVER_ERROR",
		}),
	});
}

describe("retryableSqlstate — cause 고리에서 재시도 대상만 찾는다", () => {
	test("40001·40P01 은 돌려주고 그 밖의 SQLSTATE 는 undefined 다", () => {
		expect(retryableSqlstate(wrapped("40001"))).toBe("40001");
		expect(retryableSqlstate(wrapped("40P01"))).toBe("40P01");
		expect(retryableSqlstate(wrapped("23505"))).toBeUndefined();
		expect(retryableSqlstate(wrapped("57014"))).toBeUndefined();
	});

	test("errno 가 문자열이 아니면 무시한다", () => {
		expect(retryableSqlstate(wrapped(40001))).toBeUndefined();
	});

	test("code 는 보지 않는다 — Bun 은 code 에 SQLSTATE 가 아닌 문자열을 둔다", () => {
		const onlyCode = Object.assign(new Error("x"), { code: "40001" });
		expect(retryableSqlstate(onlyCode)).toBeUndefined();
	});

	test("Error 가 아닌 값과 순환 cause 에서도 멈춘다", () => {
		expect(retryableSqlstate("40001")).toBeUndefined();
		expect(retryableSqlstate(undefined)).toBeUndefined();
		const a = new Error("a");
		const b = new Error("b", { cause: a });
		Object.assign(a, { cause: b });
		expect(retryableSqlstate(a)).toBeUndefined();
	});
});
