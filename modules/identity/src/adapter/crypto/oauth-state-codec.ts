// OAuth state 쿠키 코덱 — HMAC-SHA256 으로 봉인한다. 비밀은 바이트로 받는다(@pf/config 의 SecretString 에 의존하지 않는다).
// 형식(F10 §8): base64url(JSON{s,v,r,e}) + "." + base64url(HMAC). s=state, v=verifier, r=returnTo, e=만료(초).
import { timingSafeEqual } from "node:crypto";
import { type Instant, Result } from "@pf/kernel";
import {
	OAuthStateExpiredError,
	OAuthStateInvalidError,
} from "../../domain/errors.ts";
import type {
	OAuthStateCodec,
	OAuthStateError,
	OAuthStatePayload,
} from "../../port/oauth-state-codec.ts";

const textEncoder = new TextEncoder();

/**
 * 상수 시간 비교. `timingSafeEqual` 은 길이가 다르면 던지므로 먼저 SHA-256 으로 같은 길이로 만든다.
 * MAC 비교와 state 비교가 이 함수 하나를 쓴다.
 */
function constantTimeEqual(a: string, b: string): boolean {
	const left = Bun.CryptoHasher.hash("sha256", a);
	const right = Bun.CryptoHasher.hash("sha256", b);
	return timingSafeEqual(left, right);
}

const invalid = (): Result<never, OAuthStateInvalidError> =>
	Result.err(new OAuthStateInvalidError());

/** 개봉한 JSON 이 네 필드를 정해진 형식으로 갖췄는지 본다. */
function parsePayload(json: string): OAuthStatePayload | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(json);
	} catch {
		return null;
	}
	if (typeof parsed !== "object" || parsed === null) {
		return null;
	}
	const { s, v, r, e } = parsed as Record<string, unknown>;
	if (
		typeof s !== "string" ||
		typeof v !== "string" ||
		typeof r !== "string" ||
		typeof e !== "number" ||
		!Number.isFinite(e)
	) {
		return null;
	}
	return { state: s, verifier: v, returnTo: r, exp: e };
}

export class HmacOAuthStateCodec implements OAuthStateCodec {
	// 키 가져오기는 한 번만 한다 — 같은 Promise 를 재사용한다.
	readonly #key: Promise<CryptoKey>;

	constructor(secret: Uint8Array) {
		this.#key = crypto.subtle.importKey(
			"raw",
			new Uint8Array(secret),
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"],
		);
	}

	async seal(payload: OAuthStatePayload): Promise<string> {
		const body = Buffer.from(
			JSON.stringify({
				s: payload.state,
				v: payload.verifier,
				r: payload.returnTo,
				e: payload.exp,
			}),
		).toString("base64url");
		return `${body}.${await this.#mac(body)}`;
	}

	async open(
		cookieValue: string | undefined,
		expectedState: string | undefined,
		now: Instant,
	): Promise<Result<OAuthStatePayload, OAuthStateError>> {
		if (cookieValue === undefined) {
			return invalid();
		}
		const parts = cookieValue.split(".");
		const [body, mac] = parts;
		if (parts.length !== 2 || body === undefined || mac === undefined) {
			return invalid();
		}
		if (!constantTimeEqual(await this.#mac(body), mac)) {
			return invalid();
		}
		const payload = parsePayload(
			Buffer.from(body, "base64url").toString("utf8"),
		);
		if (payload === null) {
			return invalid();
		}
		// 만료는 서명이 맞는 값에서만 판정한다 — 변조된 값에 만료 여부를 알려 주지 않는다.
		if (!(payload.exp > Math.floor(now.getTime() / 1000))) {
			return Result.err(new OAuthStateExpiredError());
		}
		if (
			expectedState === undefined ||
			!constantTimeEqual(payload.state, expectedState)
		) {
			return invalid();
		}
		return Result.ok(payload);
	}

	async #mac(body: string): Promise<string> {
		const signature = await crypto.subtle.sign(
			"HMAC",
			await this.#key,
			textEncoder.encode(body),
		);
		return Buffer.from(signature).toString("base64url");
	}
}
