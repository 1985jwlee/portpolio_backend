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
	])("%s → edge-space (자동 trim 하지 않는다)", (_name, input) => {
		expect(ruleOf(input)).toBe("edge-space");
	});

	test("연속 공백 → repeated-space, 단일 공백은 통과", () => {
		expect(ruleOf("a  b")).toBe("repeated-space");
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
