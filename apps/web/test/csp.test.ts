import { describe, expect, test } from "bun:test";
import { buildCsp, createNonce } from "../src/lib/csp.ts";

describe("buildCsp", () => {
	const csp = buildCsp("abc123");
	const directive = (name: string) =>
		csp.split("; ").find((d) => d.startsWith(`${name} `));

	test("요청 nonce 가 script-src·style-src 에 들어간다", () => {
		expect(directive("script-src")).toContain("'nonce-abc123'");
		expect(directive("style-src")).toContain("'nonce-abc123'");
	});

	test("unsafe-inline·unsafe-eval 이 없다", () => {
		expect(csp).not.toContain("unsafe-inline");
		expect(csp).not.toContain("unsafe-eval");
	});

	test("frame-ancestors·object-src 가 막혀 있다", () => {
		expect(directive("frame-ancestors")).toBe("frame-ancestors 'none'");
		expect(directive("object-src")).toBe("object-src 'none'");
	});
});

describe("createNonce", () => {
	test("호출마다 다르다", () => {
		expect(createNonce()).not.toBe(createNonce());
	});
});
