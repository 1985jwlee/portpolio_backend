// G1 — 본문 규칙의 경계값(L2).
import { describe, expect, test } from "bun:test";
import { EntryBody } from "../../src/domain/entry-body";

const accepted = (raw: string) => EntryBody.create(raw).ok;
const value = (raw: string) => {
	const result = EntryBody.create(raw);
	return result.ok ? result.value.value : undefined;
};

describe("EntryBody", () => {
	test("500자까지 받고 501자는 거절한다", () => {
		expect(accepted("a".repeat(500))).toBe(true);
		expect(accepted("a".repeat(501))).toBe(false);
	});

	test("10줄까지 받고 11줄은 거절한다", () => {
		expect(accepted(Array(10).fill("a").join("\n"))).toBe(true);
		expect(accepted(Array(11).fill("a").join("\n"))).toBe(false);
	});

	test("NFC 로 합친 뒤 세고 이모지는 한 글자다", () => {
		// 분해형 é 는 코드포인트 둘이지만 합치면 하나다.
		expect(value("e\u0301".repeat(500))).toBe("\u00e9".repeat(500));
		expect(accepted("😀".repeat(500))).toBe(true);
		expect(accepted("😀".repeat(501))).toBe(false);
	});

	test("앞뒤 공백을 지우고 탭과 줄바꿈은 남긴다", () => {
		expect(value("  a\tb\nc \n")).toBe("a\tb\nc");
	});

	test.each([
		["빈 글", ""],
		["공백만", "  \n\t "],
		["캐리지 리턴", "a\rb"],
		["NUL", "a\u0000b"],
		["짝 깨진 서로게이트", "a\ud800b"],
		["U+202E", "a\u202eb"],
		["U+2066", "a\u2066b"],
		["U+200B 만", "\u200b\u200b"],
		["U+3164 만", "\u3164"],
	])("%s 은 거절한다", (_name, raw) => {
		expect(accepted(raw)).toBe(false);
	});

	test("U+200D 로 이은 이모지는 통과하고 그대로 저장한다", () => {
		const family = "👨\u200d👩\u200d👧";
		expect(value(family)).toBe(family);
	});
});
