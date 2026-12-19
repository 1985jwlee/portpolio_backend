import { describe, expect, test } from "bun:test";
import { routeFor } from "./dev-proxy.ts";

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
