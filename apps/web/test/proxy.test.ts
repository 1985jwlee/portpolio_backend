import { describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import proxy from "../src/proxy.ts";

const call = (path: string, headers: Record<string, string> = {}) =>
	proxy(new NextRequest(`http://localhost${path}`, { headers }));

const csp = (response: Response) =>
	response.headers.get("content-security-policy");

describe("proxy", () => {
	test.each([
		["ko-KR", "/ko"],
		["en-US", "/en"],
		["fr-FR", "/en"],
	])("%s 의 / 는 %s 로 307 이고 CSP 가 붙는다", (language, path) => {
		const response = call("/", { "accept-language": language });
		expect(response.status).toBe(307);
		expect(new URL(response.headers.get("location") ?? "").pathname).toBe(path);
		expect(csp(response)).toContain("'nonce-");
	});

	test("언어 쿠키가 Accept-Language 보다 먼저다", () => {
		const response = call("/", {
			"accept-language": "en-US",
			cookie: "NEXT_LOCALE=ko",
		});
		expect(response.headers.get("location")).toEndWith("/ko");
	});

	test("쿼리를 보존한다", () => {
		const response = call("/?loginError=user_denied", {
			"accept-language": "ko",
		});
		expect(response.headers.get("location")).toEndWith(
			"/ko?loginError=user_denied",
		);
	});

	test("통과 응답이 넘기는 요청 CSP 와 응답 CSP 가 같다", () => {
		const response = call("/ko", { "accept-language": "ko" });
		expect(response.status).toBe(200);
		expect(csp(response)).toContain("'nonce-");
		expect(
			response.headers.get("x-middleware-request-content-security-policy"),
		).toBe(csp(response));
	});
});
