import { describe, expect, test } from "bun:test";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import proxy, { config } from "../src/proxy.ts";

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

describe("matcher", () => {
	const matches = (url: string) =>
		unstable_doesMiddlewareMatch({ config, url });

	// 점이 든 주소도 언어 처리를 거쳐야 번역된 404 와 CSP 를 받는다(#53).
	test.each([
		"/",
		"/ko",
		"/none",
		"/ko/v1.0",
		"/en/a.b/c",
		"/no-such-file.txt",
		"/korea.txt",
	])("%s 는 걸린다", (url) => {
		expect(matches(url)).toBe(true);
	});

	test.each(["/api/me", "/healthz", "/_next/static/a.js", "/favicon.ico"])(
		"%s 는 걸리지 않는다",
		(url) => {
			expect(matches(url)).toBe(false);
		},
	);
});
