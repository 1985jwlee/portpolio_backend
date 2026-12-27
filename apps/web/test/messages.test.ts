import { describe, expect, test } from "bun:test";
import { DISPLAY_NAME_RULES } from "@pf/protocol/constants";
import { createTranslator } from "next-intl";
import en from "../src/messages/en.json";
import ko from "../src/messages/ko.json";

function keysOf(tree: object, prefix = ""): string[] {
	return Object.entries(tree).flatMap(([name, value]) =>
		typeof value === "string"
			? [`${prefix}${name}`]
			: keysOf(value as object, `${prefix}${name}.`),
	);
}

describe("메시지 사전", () => {
	test("두 사전의 키 집합이 같다", () => {
		expect(keysOf(en).sort()).toEqual(keysOf(ko).sort());
	});

	test.each([
		["ko", ko],
		["en", en],
	] as const)("%s 의 모든 문구가 ICU 로 해석된다", (locale, messages) => {
		const translate = createTranslator({
			locale,
			messages,
			onError: (error) => {
				throw error;
			},
		});
		const values = { seconds: 1, count: 1, max: 1, id: "a", reason: "a" };
		for (const key of keysOf(messages)) {
			expect(translate(key as "home.intro", values)).not.toBe("");
		}
	});

	test.each([
		["ko", ko],
		["en", en],
	] as const)(
		"%s 의 nameRules 가 서버 규칙을 모두 담는다",
		(_name, messages) => {
			expect(Object.keys(messages.nameRules).sort()).toEqual(
				[...DISPLAY_NAME_RULES, "unknown"].sort(),
			);
		},
	);
});
