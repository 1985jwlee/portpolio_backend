import { describe, expect, test } from "bun:test";
import { ValidationError } from "@pf/kernel";
import { GithubId } from "../../src/domain/github-id";
import { SessionId } from "../../src/domain/session-id";
import { UserId } from "../../src/domain/user-id";

describe("SessionId·UserId", () => {
	test("같은 문자열의 두 인스턴스는 equals true", () => {
		expect(SessionId.of("a").equals(SessionId.of("a"))).toBe(true);
		expect(UserId.of("a").equals(UserId.of("a"))).toBe(true);
	});

	test("다른 문자열은 equals false", () => {
		expect(SessionId.of("a").equals(SessionId.of("b"))).toBe(false);
	});

	test("같은 문자열이어도 클래스가 다르면 equals false — 세션 id 와 사용자 id 를 섞어 쓰지 못한다", () => {
		expect(UserId.of("a").equals(SessionId.of("a"))).toBe(false);
		expect(SessionId.of("a").equals(UserId.of("a"))).toBe(false);
	});
});

describe("GithubId.from", () => {
	test("양의 bigint 는 ok", () => {
		const r = GithubId.from(1n);
		expect(r.ok).toBe(true);
		if (!r.ok) throw new Error("성공이어야 한다");
		expect(r.value.value).toBe(1n);
	});

	test.each([
		["0n", 0n],
		["-1n", -1n],
		["number 1", 1],
		["문자열 '1'", "1"],
		["null", null],
		["undefined", undefined],
	])("%s → Err(ValidationError)", (_name, input) => {
		const r = GithubId.from(input);
		expect(r.ok).toBe(false);
		if (r.ok) throw new Error("실패해야 한다");
		expect(r.error).toBeInstanceOf(ValidationError);
	});

	test("같은 값은 equals true, 다른 값은 false", () => {
		const a = GithubId.from(5n);
		const b = GithubId.from(5n);
		const c = GithubId.from(6n);
		if (!a.ok || !b.ok || !c.ok) throw new Error("성공이어야 한다");
		expect(a.value.equals(b.value)).toBe(true);
		expect(a.value.equals(c.value)).toBe(false);
	});
});
