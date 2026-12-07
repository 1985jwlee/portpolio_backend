// OAuth state 쿠키 코덱 — HMAC 으로 봉인한다. 비밀은 바이트로 받는다(@pf/config 의 SecretString 에 의존하지 않는다).
// 스켈레톤(S2-3): 본문은 아직 없다.
import type { Instant, Result } from "@pf/kernel";
import type {
	OAuthStateCodec,
	OAuthStateError,
	OAuthStatePayload,
} from "../../port/oauth-state-codec.ts";

export class HmacOAuthStateCodec implements OAuthStateCodec {
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #secret: Uint8Array;

	constructor(secret: Uint8Array) {
		this.#secret = secret;
	}

	seal(_payload: OAuthStatePayload): string {
		throw new Error("not implemented: S2-3 HmacOAuthStateCodec.seal");
	}

	open(
		_cookieValue: string,
		_now: Instant,
	): Result<OAuthStatePayload, OAuthStateError> {
		throw new Error("not implemented: S2-3 HmacOAuthStateCodec.open");
	}
}
