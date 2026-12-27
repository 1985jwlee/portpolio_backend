import { describe, expect, test } from "bun:test";
import { ValidationError } from "@pf/kernel";
import { DisplayName } from "../../src/domain/display-name";

const ruleOf = (input: unknown): unknown => {
	const r = DisplayName.create(input);
	if (r.ok) throw new Error("실패해야 한다");
	expect(r.error).toBeInstanceOf(ValidationError);
	return (r.error.details as { rule: string }).rule;
};
const nameOf = (input: unknown): string => {
	const r = DisplayName.create(input);
	if (!r.ok) throw new Error("성공이어야 한다");
	return r.value.value;
};

describe("DisplayName.create — 코드포인트 길이 경계", () => {
	test.each([
		[1, false],
		[2, true],
		[20, true],
		[21, false],
	])("가 × %i → ok=%p", (n, ok) => {
		expect(DisplayName.create("가".repeat(n)).ok).toBe(ok);
	});

	test("빈 문자열은 길이로 거부한다", () => {
		expect(ruleOf("")).toBe("length");
	});

	test("이모지는 코드포인트 하나로 센다 — 20개 통과, 21개 거부", () => {
		const twenty = "😀".repeat(20); // UTF-16 길이 40
		expect(twenty.length).toBe(40);
		expect(DisplayName.create(twenty).ok).toBe(true);
		expect(ruleOf("😀".repeat(21))).toBe("length");
	});

	test("UTF-16 길이로는 20을 넘지만 코드포인트로는 20인 문자열은 통과한다", () => {
		const mixed = `${"😀".repeat(10)}${"a".repeat(10)}`;
		expect(mixed.length).toBe(30);
		expect([...mixed]).toHaveLength(20);
		expect(nameOf(mixed)).toBe(mixed);
	});
});

describe("DisplayName.create — NFC 정규화", () => {
	test("결합 문자열은 정규화 뒤 길이로 판정한다 — e + U+0301 은 1자라 거부", () => {
		expect("é".length).toBe(2);
		expect(ruleOf("é")).toBe("length");
	});

	test("정규화한 값을 보관한다 — 'é' 두 개", () => {
		const value = nameOf("éé");
		expect(value).toBe("éé");
		expect([...value]).toHaveLength(2);
	});
});

describe("DisplayName.create — 문자 규칙", () => {
	test.each([
		["개행", "ab\ncd"],
		["널 문자", "ab\u0000cd"],
		["탭", "ab\tcd"],
		["DEL", "ab\u007fcd"],
	])("제어문자(%s) → control", (_name, input) => {
		expect(ruleOf(input)).toBe("control");
	});

	test.each([
		["앞 공백", " ab"],
		["뒤 공백", "ab "],
		["앞뒤 전각 공백", "　ab"],
	])("%s → edge_space (자동 trim 하지 않는다)", (_name, input) => {
		expect(ruleOf(input)).toBe("edge_space");
	});

	test("연속 공백 → repeated_space, 단일 공백은 통과", () => {
		expect(ruleOf("a  b")).toBe("repeated_space");
		expect(nameOf("a b")).toBe("a b");
	});

	test.each([
		["number", 5],
		["null", null],
		["undefined", undefined],
		["배열", ["ab"]],
	])("문자열이 아닌 입력(%s) → type", (_name, input) => {
		expect(ruleOf(input)).toBe("type");
	});

	test("오류 details 는 규칙 이름뿐이고 입력 원문을 싣지 않는다", () => {
		const r = DisplayName.create("비밀 비밀\n");
		if (r.ok) throw new Error("실패해야 한다");
		expect(r.error.details).toEqual({ rule: "control" });
		expect(r.error.message).not.toContain("비밀");
	});
});

describe("DisplayName.create — 방향 제어·보이지 않는 문자", () => {
	// 코드포인트는 `\u` 표기로 적어 눈에 보이게 한다.
	test.each([
		["한글", "홍길동"],
		["옛한글 자모", "\u1112\u119E\u11AB글"],
		["한자", "漢字"],
		["히브리 글자", "\u05D0\u05D1"],
		["아랍 글자", "\u0645\u062D"],
		["가족 이모지", "a\u{1F468}\u200D\u{1F469}\u200D\u{1F467}"],
		["무지개 깃발", "a\u{1F3F3}\uFE0F\u200D\u{1F308}"],
		["해적 깃발", "a\u{1F3F4}\u200D\u2620\uFE0F"],
		["피부색", "a\u{1F44D}\u{1F3FD}"],
		["국기", "a\u{1F1F0}\u{1F1F7}"],
		[
			"지역 깃발(태그 문자)",
			"a\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
		],
		["하트", "a\u2764\uFE0F"],
		["키캡", "a1\uFE0F\u20E3"],
		["아랍 글자 사이 ZWNJ", "\u0645\u06CC\u200C\u062E"],
		["인도계 비라마 뒤 ZWJ", "\u0915\u094D\u200D\u0937"],
		["한자 이체자 선택자", "\u845B\u{E0100}城"],
	])("%s 은 받는다", (_name, input) => {
		expect(DisplayName.create(input).ok).toBe(true);
	});

	test.each([
		["U+202A", "ab\u202Acd"],
		["U+202E", "ab\u202Ecd"],
		["U+2066", "ab\u2066cd"],
		["U+2069", "ab\u2069cd"],
		["U+200E", "ab\u200Ecd"],
		["U+200F", "ab\u200Fcd"],
		["U+061C", "ab\u061Ccd"],
		["폭 없는 공백", "ab\u200Bcd"],
		["단어 결합자", "ab\u2060cd"],
		["BOM", "\uFEFFabcd"],
		["소프트 하이픈", "ab\u00ADcd"],
		["라틴 사이 ZWNJ", "ab\u200Ccd"],
		["한글 사이 ZWJ", "가\u200D나"],
		["묶이지 않는 이모지 사이 ZWJ", "\u{1F600}\u200D\u{1F600}"],
		["한글 채움 U+3164", "ab\u3164"],
		["한글 채움 U+115F", "ab\u115F"],
		["한글 채움 U+1160", "ab\u1160"],
		["한글 채움 U+FFA0", "ab\uFFA0"],
		["점자 공백", "ab\u2800"],
		["줄 구분자", "ab\u2028cd"],
		["문단 구분자", "ab\u2029cd"],
		["깨진 서로게이트", "ab\uD800"],
		["한자 아닌 글자의 이체자 선택자", "ab\u{E0100}"],
	])("%s → invisible", (_name, input) => {
		expect(ruleOf(input)).toBe("invisible");
	});
});

describe("DisplayName.fromStored", () => {
	test("방향 제어 문자가 든 저장된 이름을 그대로 받는다", () => {
		const stored = DisplayName.fromStored("ab\u202Ecd");
		expect(stored.ok && stored.value.value).toBe("ab\u202Ecd");
	});

	test.each([
		["길이", "a"],
		["제어 문자", "ab\ncd"],
	])("%s 위반은 여전히 거절한다", (_name, input) => {
		expect(DisplayName.fromStored(input).ok).toBe(false);
	});
});
