import { describe, expect, test } from "bun:test";
import { parseTheme, themeCookie } from "../src/lib/theme.ts";

describe("theme 쿠키", () => {
	test.each([
		["light", "light"],
		["dark", "dark"],
		["system", undefined],
		[undefined, undefined],
	] as const)("%p → %p", (raw, expected) => {
		expect(parseTheme(raw)).toBe(expected);
	});

	test("고르면 1년, 시스템이면 지운다", () => {
		expect(themeCookie("dark")).toBe(
			"theme=dark; Max-Age=31536000; Path=/; SameSite=Lax",
		);
		expect(themeCookie(undefined)).toBe(
			"theme=; Max-Age=0; Path=/; SameSite=Lax",
		);
	});
});
