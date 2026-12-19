import { describe, expect, test } from "bun:test";
import {
	loginErrorMessage,
	loginHref,
	logoutInit,
	parseMe,
} from "../src/lib/me.ts";

describe("logoutInit", () => {
	test("api SchemaGuard 가 요구하는 JSON media type 을 싣고 Idempotency-Key 는 넣지 않는다", () => {
		const init = logoutInit();
		const headers = new Headers(init.headers);
		expect(init.method).toBe("POST");
		expect(init.credentials).toBe("same-origin");
		expect(headers.get("content-type")).toBe("application/json");
		expect(headers.has("idempotency-key")).toBe(false);
	});
});

describe("parseMe", () => {
	test("익명·사용자 계약 모양을 그대로 돌려주고 여분 필드는 버린다", () => {
		expect(
			parseMe({
				kind: "anonymous",
				displayName: "손님-1",
				isAdmin: false,
				userId: "x",
			}),
		).toEqual({
			kind: "anonymous",
			displayName: "손님-1",
			isAdmin: false,
		});
		expect(
			parseMe({ kind: "user", displayName: "kim", isAdmin: true }),
		).toEqual({
			kind: "user",
			displayName: "kim",
			isAdmin: true,
		});
	});

	test("계약 밖 모양은 undefined", () => {
		expect(parseMe(null)).toBeUndefined();
		expect(
			parseMe({ kind: "robot", displayName: "a", isAdmin: false }),
		).toBeUndefined();
		expect(parseMe({ kind: "user", isAdmin: false })).toBeUndefined();
		expect(
			parseMe({ kind: "user", displayName: "a", isAdmin: "yes" }),
		).toBeUndefined();
	});
});

describe("loginHref", () => {
	test("returnTo 를 인코딩한다", () => {
		expect(loginHref("/a b?x=1")).toBe(
			"/api/auth/github?returnTo=%2Fa%20b%3Fx%3D1",
		);
	});
});

describe("loginErrorMessage", () => {
	test("null 은 문구 없음, user_denied 는 취소 안내, 그 밖은 일반 실패", () => {
		expect(loginErrorMessage(null)).toBeUndefined();
		expect(loginErrorMessage("user_denied")).toContain("취소");
		expect(loginErrorMessage("whatever")).toContain("실패");
	});
});
