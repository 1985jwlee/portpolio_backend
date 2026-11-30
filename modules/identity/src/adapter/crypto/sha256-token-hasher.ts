import { PermanentError } from "@pf/kernel";
import type { RawSessionToken } from "../../domain/raw-session-token";
import { TokenHash } from "../../domain/token-hash";
import type { TokenHasher } from "../../port/token-hasher";

/**
 * SHA-256 해시. `Bun.CryptoHasher.hash` 일회 호출이다 — `createHash().update()` 는 B11-write 가 DB 쓰기와 구별하지 못해 위반으로 잡는다.
 */
export class Sha256TokenHasher implements TokenHasher {
	hash(raw: RawSessionToken): TokenHash {
		// 문자열 입력은 UTF-8 바이트로 해시된다. 토큰은 ASCII(base64url)라 인코딩 차이가 없다.
		const digest = Bun.CryptoHasher.hash("sha256", raw.reveal());
		const result = TokenHash.from(digest);
		if (!result.ok) {
			// SHA-256 은 항상 32바이트라 도달할 수 없다 — 도달하면 런타임이 계약을 어긴 것이다.
			throw new PermanentError({
				message: "SHA-256 결과가 32바이트가 아니다",
				cause: result.error,
			});
		}
		return result.value;
	}
}
