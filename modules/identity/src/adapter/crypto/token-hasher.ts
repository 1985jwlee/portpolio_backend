// 세션 토큰 해시기 — SHA-256.
// 스켈레톤(S2-1): 본문은 아직 없다.
import type { RawSessionToken } from "../../domain/raw-session-token";
import type { TokenHash } from "../../domain/token-hash";
import type { TokenHasher } from "../../port/token-hasher.ts";

export class Sha256TokenHasher implements TokenHasher {
	hash(_raw: RawSessionToken): TokenHash {
		throw new Error("not implemented: S2-1 Sha256TokenHasher.hash");
	}
}
