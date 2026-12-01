// 직렬화 재시도의 순수 판정(L2) — 지연 구간의 경계와 SQLSTATE 를 찾는 규칙. 재시도 반복문 자체는 integration/unit-of-work.test.ts 가 본다.
import { describe, expect, test } from "bun:test";
import {
	classifyDbError,
	retryableSqlstate,
	retryDelayMs,
} from "../src/unit-of-work.ts";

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

// Bun.SQL 의 연결 계열 오류는 errno 없이 code 만 가진다 — 실측한 모양(ERR_POSTGRES_CONNECTION_REFUSED)을 흉내 낸다.
function clientCoded(code: string): Error {
	return Object.assign(new Error("Failed to connect"), { code });
}

describe("classifyDbError — 연결 불가·시간 초과만 일시 장애", () => {
	const TRANSIENT_SQLSTATES = [
		"08000",
		"08001",
		"08003",
		"08004",
		"08006",
		"08007",
		"57P01",
		"57P02",
		"57P03",
		"53300",
		"57014",
		"55P03",
		"25P03",
		"57P05",
	];
	const TRANSIENT_CLIENT_CODES = [
		"ERR_POSTGRES_CONNECTION_CLOSED",
		"ERR_POSTGRES_CONNECTION_FAILED",
		"ERR_POSTGRES_CONNECTION_REFUSED",
		"ERR_POSTGRES_CONNECTION_TIMEOUT",
		"ERR_POSTGRES_IDLE_TIMEOUT",
		"ERR_POSTGRES_LIFETIME_TIMEOUT",
	];

	test.each(TRANSIENT_SQLSTATES)("SQLSTATE %s 는 일시 장애다", (sqlstate) => {
		expect(classifyDbError(wrapped(sqlstate))).toEqual({
			transient: true,
			sqlstate,
			clientCode: "ERR_POSTGRES_SERVER_ERROR",
		});
	});

	test.each(TRANSIENT_CLIENT_CODES)(
		"클라이언트 코드 %s 는 일시 장애다",
		(code) => {
			expect(classifyDbError(clientCoded(code))).toEqual({
				transient: true,
				sqlstate: undefined,
				clientCode: code,
			});
		},
	);

	test("영구 오류 — 제약·직렬화·문법·프로토콜 위반 SQLSTATE 는 일시 장애가 아니다", () => {
		for (const sqlstate of [
			"23505",
			"23503",
			"40001",
			"40P01",
			"42601",
			"08P01",
		]) {
			const result = classifyDbError(wrapped(sqlstate));
			expect(result.transient).toBe(false);
			expect(result.sqlstate).toBe(sqlstate);
		}
	});

	test("영구 오류 — 서버 오류·TLS·인증 계열 클라이언트 코드는 일시 장애가 아니다", () => {
		for (const code of [
			"ERR_POSTGRES_SERVER_ERROR",
			"ERR_POSTGRES_TLS_NOT_AVAILABLE",
			"ERR_POSTGRES_AUTHENTICATION_FAILED_PBKDF2",
			"ERR_POSTGRES_QUERY_CANCELLED",
			"ERR_POSTGRES_UNEXPECTED_MESSAGE",
		]) {
			expect(classifyDbError(clientCoded(code))).toEqual({
				transient: false,
				sqlstate: undefined,
				clientCode: code,
			});
		}
	});

	test("래퍼 한 겹 아래의 연결 코드를 찾고, 상한(5) 밖이면 못 찾는다", () => {
		const refused = clientCoded("ERR_POSTGRES_CONNECTION_REFUSED");
		expect(
			classifyDbError(new Error("Failed query", { cause: refused })),
		).toEqual({
			transient: true,
			sqlstate: undefined,
			clientCode: "ERR_POSTGRES_CONNECTION_REFUSED",
		});

		// 연결 코드가 6번째 고리에 있다 — 깊이 상한(5) 밖이라 보지 않는다.
		let chain: Error = refused;
		for (let i = 0; i < 5; i += 1) {
			chain = new Error(`wrap${i}`, { cause: chain });
		}
		expect(classifyDbError(chain).transient).toBe(false);
	});

	test("sqlstate·clientCode 는 고리에서 처음 만난 문자열이다", () => {
		const inner = Object.assign(new Error("inner"), {
			errno: "57014",
			code: "ERR_POSTGRES_SERVER_ERROR",
		});
		const outer = Object.assign(new Error("outer", { cause: inner }), {
			errno: "23505",
			code: "OUTER_CODE",
		});
		// 바깥 고리가 먼저라 값은 바깥 것이지만, 안쪽 57014 가 일시 장애 판정을 만든다.
		expect(classifyDbError(outer)).toEqual({
			transient: true,
			sqlstate: "23505",
			clientCode: "OUTER_CODE",
		});
	});

	test("Error 가 아닌 값·undefined·숫자 errno 는 분류하지 않는다", () => {
		const none = {
			transient: false,
			sqlstate: undefined,
			clientCode: undefined,
		};
		expect(classifyDbError("57014")).toEqual(none);
		expect(classifyDbError(undefined)).toEqual(none);
		expect(classifyDbError({ errno: "57014" })).toEqual(none);
		expect(classifyDbError(wrapped(57014)).transient).toBe(false);
		expect(classifyDbError(wrapped(57014)).sqlstate).toBeUndefined();
	});

	test("순환 cause 에서도 멈춘다", () => {
		const a = new Error("a");
		const b = new Error("b", { cause: a });
		Object.assign(a, { cause: b });
		expect(classifyDbError(a).transient).toBe(false);
	});
});
