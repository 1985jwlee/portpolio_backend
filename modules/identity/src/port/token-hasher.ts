import type { RawSessionToken } from "../domain/raw-session-token";
import type { TokenHash } from "../domain/token-hash";

/** 토큰 원문 → 저장용 해시. 같은 원문은 항상 같은 해시이고 동기로 끝난다. 구현은 SHA-256 이다. */
export interface TokenHasher {
	hash(raw: RawSessionToken): TokenHash;
}
