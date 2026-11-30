// 세션 토큰 해시 포트 — DB 표를 건드리지 않는다.
import type { RawSessionToken, TokenHash } from "../domain/session.ts";

export interface TokenHasher {
	hash(raw: RawSessionToken): TokenHash;
}
