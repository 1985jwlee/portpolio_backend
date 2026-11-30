import { describe, expect, test } from "bun:test";
import { Result } from "@pf/kernel";
import { NodeTokenGenerator } from "../../src/adapter/crypto/node-token-generator";
import { Sha256TokenHasher } from "../../src/adapter/crypto/sha256-token-hasher";
import { RawSessionToken } from "../../src/domain/raw-session-token";
import { rawTokenOf } from "../support/builders";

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
});
