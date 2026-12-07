import { describe, expect, test } from "bun:test";
import { PermanentError, Result } from "@pf/kernel";
import { NodeTokenGenerator } from "../../src/adapter/crypto/node-token-generator";
import { Sha256TokenHasher } from "../../src/adapter/crypto/sha256-token-hasher";
import { RawSessionToken } from "../../src/domain/raw-session-token";
import { rawTokenOf } from "../support/builders";
import { SequenceTokenGenerator } from "../support/sequence-token-generator";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

describe("Sha256TokenHasher", () => {
	const hasher = new Sha256TokenHasher();

	test("알려진 벡터와 일치한다 — printf %s <43자> | sha256sum", () => {
		const raw = Result.unwrapOrThrow(
			RawSessionToken.from(`${"abcdefghij".repeat(4)}xyz`),
		);
		expect(hex(hasher.hash(raw).toBytes())).toBe(
			"4d71f493501bf2125d4283cbaf714b047bcb3fb11fbad923171f36b095557640",
		);
	});

	test("같은 원문은 같은 해시, 다른 원문은 다른 해시다", () => {
		expect(
			hasher.hash(rawTokenOf("a")).equals(hasher.hash(rawTokenOf("a"))),
		).toBe(true);
		expect(
			hasher.hash(rawTokenOf("a")).equals(hasher.hash(rawTokenOf("b"))),
		).toBe(false);
	});

	test("해시는 32바이트이고 원문 문자열을 담지 않는다", () => {
		const raw = rawTokenOf("a");
		const bytes = hasher.hash(raw).toBytes();
		expect(bytes).toHaveLength(32);
		expect(hex(bytes)).not.toContain(Buffer.from(raw.reveal()).toString("hex"));
	});
});

describe("NodeTokenGenerator", () => {
	const generator = new NodeTokenGenerator();

	test("43자 base64url 이고 32바이트로 되돌려진다", () => {
		const text = generator.newToken().reveal();
		expect(text).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(Buffer.from(text, "base64url")).toHaveLength(32);
	});

	test("RawSessionToken 이다 — 로그에 찍어도 마스크다", () => {
		const token = generator.newToken();
		expect(token).toBeInstanceOf(RawSessionToken);
		expect(`${token}`).toBe("***");
	});

	test("1000개를 만들어도 겹치지 않는다", () => {
		const seen = new Set<string>();
		for (let i = 0; i < 1000; i++) {
			seen.add(generator.newToken().reveal());
		}
		expect(seen.size).toBe(1000);
	});

	test("newOpaque — 요청한 바이트 수로 되돌려지는 base64url 이고 겹치지 않는다", () => {
		const text = generator.newOpaque(24);
		expect(text).toMatch(/^[A-Za-z0-9_-]{32}$/);
		expect(Buffer.from(text, "base64url")).toHaveLength(24);
		const seen = new Set<string>();
		for (let i = 0; i < 1000; i++) {
			seen.add(generator.newOpaque(16));
		}
		expect(seen.size).toBe(1000);
	});

	test("newOpaque — 0·음수·소수·NaN·무한대·상한 초과는 거절하고 상한은 허용한다", () => {
		for (const bad of [
			0,
			-1,
			1.5,
			Number.NaN,
			Number.POSITIVE_INFINITY,
			65_537,
			2 ** 40,
		]) {
			expect(() => generator.newOpaque(bad)).toThrow(PermanentError);
		}
		expect(Buffer.from(generator.newOpaque(65_536), "base64url")).toHaveLength(
			65_536,
		);
	});
});

describe("SequenceTokenGenerator.newOpaque (시험 대역)", () => {
	const BAD = [
		0,
		-1,
		1.5,
		Number.NaN,
		Number.POSITIVE_INFINITY,
		65_537,
		2 ** 40,
	];

	test("정한 값을 차례로 내고 목록이 비면 마지막 값을 되풀이하며 횟수를 센다", () => {
		const generator = new SequenceTokenGenerator([], ["a", "b"]);
		expect([
			generator.newOpaque(16),
			generator.newOpaque(16),
			generator.newOpaque(16),
		]).toEqual(["a", "b", "b"]);
		expect(generator.opaqueCalls).toBe(3);
	});

	test("실제 구현과 같은 입력을 거절한다 — 대역만 느슨해 잘못된 호출이 시험에서만 통과하지 않게", () => {
		const fake = new SequenceTokenGenerator([]);
		const real = new NodeTokenGenerator();
		for (const bad of BAD) {
			expect(() => fake.newOpaque(bad)).toThrow(PermanentError);
			expect(() => real.newOpaque(bad)).toThrow(PermanentError);
		}
		expect(fake.opaqueCalls).toBe(0);
		expect(() => fake.newOpaque(65_536)).not.toThrow();
	});
});
