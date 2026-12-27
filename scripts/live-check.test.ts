import { describe, expect, test } from "bun:test";
import {
	checkNonce,
	checkRootRedirect,
	checkSecurityHeaders,
	checkSessionCookie,
} from "./live-check.ts";

const sample = (nonce: string, scripts = 1) => ({
	csp: `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
	html: "<html>".concat(
		...Array.from(
			{ length: scripts },
			() => `<script nonce="${nonce}">x</script>`,
		),
	),
});

describe("checkNonce", () => {
	test("nonce 가 전부 다르고 모든 script 에 있으면 통과", () => {
		expect(checkNonce([sample("a"), sample("b", 2)]).ok).toBe(true);
	});
	test("nonce 중복이면 실패", () => {
		expect(checkNonce([sample("a"), sample("a")]).ok).toBe(false);
	});
	test("nonce 없는 script 가 있으면 실패", () => {
		const bad = {
			...sample("a"),
			html: `${sample("a").html}<script>y</script>`,
		};
		expect(checkNonce([bad]).ok).toBe(false);
	});
	test("CSP 가 없으면 실패", () => {
		expect(checkNonce([{ csp: null, html: "" }]).ok).toBe(false);
	});
});

describe("checkRootRedirect", () => {
	const base = new URL("https://example.test");
	test.each(["/ko", "https://example.test/en"])("307 %s 는 통과", (to) => {
		expect(checkRootRedirect(307, to, base).ok).toBe(true);
	});
	test.each([
		[200, null],
		[302, "/ko"],
		[307, "http://localhost:3000/ko"],
		[307, "/none"],
	] as const)("%i %s 는 실패", (status, to) => {
		expect(checkRootRedirect(status, to, base).ok).toBe(false);
	});
});

describe("checkSessionCookie", () => {
	const good =
		"__Host-sid=abc; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=60";
	test("속성이 다 있으면 통과", () => {
		expect(checkSessionCookie(good, "__Host-sid").ok).toBe(true);
	});
	for (const drop of ["Path=/", "HttpOnly", "Secure", "SameSite=Lax"]) {
		test(`${drop} 가 빠지면 실패`, () => {
			expect(
				checkSessionCookie(good.replace(`; ${drop}`, ""), "__Host-sid").ok,
			).toBe(false);
		});
	}
	test("Domain 이 있으면 실패", () => {
		expect(
			checkSessionCookie(`${good}; Domain=example.com`, "__Host-sid").ok,
		).toBe(false);
	});
	test("Set-Cookie 가 없으면 실패", () => {
		expect(checkSessionCookie(null, "__Host-sid").ok).toBe(false);
	});
});

describe("checkSecurityHeaders", () => {
	const all = {
		"strict-transport-security": "max-age=1",
		"x-content-type-options": "nosniff",
		"referrer-policy": "no-referrer",
		"permissions-policy": "geolocation=()",
		"cross-origin-opener-policy": "same-origin",
		"x-frame-options": "DENY",
	};
	test("전부 있으면 통과", () => {
		expect(checkSecurityHeaders(new Headers(all)).ok).toBe(true);
	});
	test("하나 빠지면 실패", () => {
		const { "x-frame-options": _drop, ...rest } = all;
		expect(checkSecurityHeaders(new Headers(rest)).ok).toBe(false);
	});
});
