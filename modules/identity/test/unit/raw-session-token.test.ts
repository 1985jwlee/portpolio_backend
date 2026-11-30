import { describe, expect, test } from "bun:test";
import { Result, ValidationError } from "@pf/kernel";
import { RawSessionToken } from "../../src/domain/raw-session-token";

const VALID = `${"abcdefghij".repeat(4)}xyz`; // 43자
const failureOf = (input: unknown) => {
	const r = RawSessionToken.from(input);
	if (r.ok) throw new Error("실패해야 한다");
	return r.error;
};

describe("RawSessionToken.from — 쿠키 원문 형식 검사", () => {
	test("base64url 43자 → ok, reveal 이 원문을 돌려준다", () => {
		expect(VALID).toHaveLength(43);
		const token = Result.unwrapOrThrow(RawSessionToken.from(VALID));
		expect(token.reveal()).toBe(VALID);
	});

	test("문자 집합 경계 — 대문자·소문자·숫자·`_`·`-` 는 통과", () => {
		const all = `${"A".repeat(10)}${"z".repeat(10)}${"0".repeat(10)}${"9".repeat(10)}_-_`;
		expect(all).toHaveLength(43);
		expect(RawSessionToken.from(all).ok).toBe(true);
	});

	test.each([
		[42, "a".repeat(42)],
		[44, "a".repeat(44)],
		[0, ""],
	])("길이 %i → Err", (_n, input) => {
		expect(failureOf(input)).toBeInstanceOf(ValidationError);
	});

	test.each(["+", "/", "=", " ", "\n", "가"])(
		"43자 중 한 글자가 %j → Err (base64url 이 아니다)",
		(bad) => {
			const input = `${"a".repeat(42)}${bad}`;
			expect([...input]).toHaveLength(43);
			expect(RawSessionToken.from(input).ok).toBe(false);
		},
	);

	test("끝에 개행이 붙은 43자도 거부한다 — 정규식 끝 앵커가 개행을 봐주지 않는다", () => {
		expect(RawSessionToken.from(`${"a".repeat(42)}\n`).ok).toBe(false);
		expect(RawSessionToken.from(`${"a".repeat(43)}\n`).ok).toBe(false);
	});

	test.each([
		["number", 5],
		["null", null],
		["undefined", undefined],
		["배열", ["a"]],
		["Uint8Array", new Uint8Array(43)],
	])("문자열이 아닌 입력(%s) → Err", (_name, input) => {
		expect(failureOf(input)).toBeInstanceOf(ValidationError);
	});

	test("오류 details 에 입력 원문이 들어가지 않는다 — 길이와 타입만", () => {
		const secretLike = `${"abcdefghij".repeat(4)}+/=`; // 43자지만 형식 위반
		const error = failureOf(secretLike);
		const dump = JSON.stringify(error.details) + error.message;
		expect(dump).not.toContain("abcdefghij");
		expect(error.details).toEqual({
			expected: "base64url(43)",
			actualType: "string",
			length: 43,
		});
	});
});

describe("RawSessionToken — 원문 마스킹", () => {
	const token = Result.unwrapOrThrow(RawSessionToken.from(VALID));
	const FRAGMENT = "abcdefghij";

	test("toString·String()·템플릿 리터럴은 마스크만 낸다", () => {
		expect(token.toString()).toBe("***");
		expect(String(token)).toBe("***");
		expect(`${token}`).toBe("***");
	});

	test("JSON.stringify 는 값이든 객체 속성이든 마스크만 낸다", () => {
		expect(JSON.stringify(token)).toBe('"***"');
		expect(JSON.stringify({ token, list: [token] })).not.toContain(FRAGMENT);
	});

	test("Bun.inspect 결과에 원문이 없다 — 객체 안에 들어 있어도 같다", () => {
		expect(Bun.inspect(token)).not.toContain(FRAGMENT);
		expect(Bun.inspect({ token })).not.toContain(FRAGMENT);
	});

	test("열거 가능한 키에 원문이 없다", () => {
		expect(Object.keys(token)).toEqual([]);
		expect(Object.values(token)).toEqual([]);
	});

	test("equals — 같은 원문 true, 다른 원문 false", () => {
		const same = Result.unwrapOrThrow(RawSessionToken.from(VALID));
		const other = Result.unwrapOrThrow(RawSessionToken.from("b".repeat(43)));
		expect(token.equals(same)).toBe(true);
		expect(token.equals(other)).toBe(false);
	});
});
