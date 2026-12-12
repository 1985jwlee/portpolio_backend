// OAuth state 코덱 시험(L2) — 실제 HMAC 으로 봉인·개봉한다.
import { describe, expect, test } from "bun:test";
import { HmacOAuthStateCodec } from "../../src/adapter/crypto/oauth-state-codec";
import {
	OAuthStateExpiredError,
	OAuthStateInvalidError,
} from "../../src/domain/errors";
import type { OAuthStatePayload } from "../../src/port/oauth-state-codec";
import { at, T0 } from "../support/builders";

const SECRET = new Uint8Array(32).fill(7);
const EXP_SECONDS = Math.floor(T0.getTime() / 1000) + 600;
const PAYLOAD: OAuthStatePayload = {
	state: "state-1",
	verifier: "v".repeat(43),
	returnTo: "/guestbook?x=1#a",
	exp: EXP_SECONDS,
};

describe("HmacOAuthStateCodec", () => {
	const codec = new HmacOAuthStateCodec(SECRET);
	const open = (
		cookie: string | undefined,
		state: string | undefined,
		now = T0,
	) => codec.open(cookie, state, now);

	test("seal 한 값은 open 으로 되돌아온다", async () => {
		const opened = await open(await codec.seal(PAYLOAD), "state-1");
		expect(opened.ok && opened.value).toEqual(PAYLOAD);
	});

	test("값이 없으면 oauth_state_invalid", async () => {
		const opened = await open(undefined, "state-1");
		expect(!opened.ok && opened.error).toBeInstanceOf(OAuthStateInvalidError);
	});

	test("본문이 변조되면 oauth_state_invalid", async () => {
		const sealed = await codec.seal(PAYLOAD);
		const [, mac] = sealed.split(".");
		const forged = Buffer.from(
			JSON.stringify({ s: "state-1", v: "x", r: "//evil.com", e: EXP_SECONDS }),
		).toString("base64url");
		const opened = await open(`${forged}.${mac}`, "state-1");
		expect(!opened.ok && opened.error).toBeInstanceOf(OAuthStateInvalidError);
	});

	test("다른 비밀로 봉인한 값은 oauth_state_invalid", async () => {
		const other = new HmacOAuthStateCodec(new Uint8Array(32).fill(9));
		const opened = await open(await other.seal(PAYLOAD), "state-1");
		expect(!opened.ok && opened.error).toBeInstanceOf(OAuthStateInvalidError);
	});

	test("서명 길이가 달라도 던지지 않고 invalid 다", async () => {
		const sealed = await codec.seal(PAYLOAD);
		const [body] = sealed.split(".");
		for (const cookie of [
			`${body}.`,
			`${body}.a`,
			`${body}.${"a".repeat(500)}`,
		]) {
			const opened = await open(cookie, "state-1");
			expect(!opened.ok && opened.error).toBeInstanceOf(OAuthStateInvalidError);
		}
	});

	test("점이 둘이 아니면 invalid", async () => {
		const sealed = await codec.seal(PAYLOAD);
		for (const cookie of ["", "abc", `${sealed}.extra`]) {
			const opened = await open(cookie, "state-1");
			expect(!opened.ok && opened.error).toBeInstanceOf(OAuthStateInvalidError);
		}
	});

	test("만료 시각이 지났거나 같으면 oauth_state_expired", async () => {
		const sealed = await codec.seal(PAYLOAD);
		const atExp = at((EXP_SECONDS - T0.getTime() / 1000) * 1000);
		const opened = await open(sealed, "state-1", atExp);
		expect(!opened.ok && opened.error).toBeInstanceOf(OAuthStateExpiredError);
	});

	test("만료 1초 전이면 열린다", async () => {
		const sealed = await codec.seal(PAYLOAD);
		const justBefore = at((EXP_SECONDS - 1 - T0.getTime() / 1000) * 1000);
		expect((await open(sealed, "state-1", justBefore)).ok).toBe(true);
	});

	test("쿼리 state 가 없거나 다르면 invalid", async () => {
		const sealed = await codec.seal(PAYLOAD);
		for (const state of [undefined, "", "state-2", "state-1 "]) {
			const opened = await open(sealed, state);
			expect(!opened.ok && opened.error).toBeInstanceOf(OAuthStateInvalidError);
		}
	});
});
