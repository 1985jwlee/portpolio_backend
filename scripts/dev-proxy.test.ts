import { describe, expect, test } from "bun:test";
import { routeFor, upstreamHeaders } from "./dev-proxy.ts";

describe("routeFor", () => {
	test.each([
		["/api/me", "api"],
		["/api/auth/github", "api"],
		["/api/auth/github/callback", "api"],
		["/", "web"],
		["/_next/static/x", "web"],
		["/apiary", "web"],
		["/api", "web"],
		["/healthz", "blocked"],
		["/HealthZ/", "blocked"],
		["/readyz", "blocked"],
		["/metrics/x", "blocked"],
	] as const)("%s → %s", (pathname, expected) => {
		expect(routeFor(pathname)).toBe(expected);
	});
});

describe("upstreamHeaders", () => {
	test("x-request-id 는 들어온 값을 덮어 nginx 와 같은 16진 32자로 넘긴다", () => {
		const incoming = new Headers({
			"x-request-id": "client-sent",
			"x-forwarded-for": "203.0.113.5",
			"accept-encoding": "gzip",
			origin: "http://localhost:8080",
		});
		const headers = upstreamHeaders(incoming);
		expect(headers.get("x-request-id")).toMatch(/^[0-9a-f]{32}$/);
		expect(headers.get("x-forwarded-for")).toBeNull();
		expect(headers.get("origin")).toBe("http://localhost:8080");
		expect(headers.get("accept-encoding")).toBe("identity");
	});

	test("x-request-id 는 요청마다 다르다", () => {
		const idOf = () => upstreamHeaders(new Headers()).get("x-request-id");
		expect(idOf()).not.toBe(idOf());
	});
});
