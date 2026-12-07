import { PermanentError } from "@pf/kernel";
import { RawSessionToken } from "../../domain/raw-session-token";
import type { TokenGenerator } from "../../port/token-generator";

const TOKEN_BYTES = 32;
/** 정책 상한 — Web Crypto 규격의 `getRandomValues` 한도(65536)와 맞췄다. 규격을 따르는 Node·브라우저는 넘기면 던지지만 Bun 은 막지 않으므로, 런타임과 무관하게 도메인 오류로 거절하려고 직접 검사한다. */
const MAX_OPAQUE_BYTES = 65_536;

/** CSPRNG 바이트를 base64url(패딩 없음)로 쓴 토큰·불투명 값을 낸다. */
export class NodeTokenGenerator implements TokenGenerator {
	newToken(): RawSessionToken {
		const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES));
		const result = RawSessionToken.from(
			Buffer.from(bytes).toString("base64url"),
		);
		if (!result.ok) {
			// 32바이트의 base64url 은 항상 43자라 도달할 수 없다.
			throw new PermanentError({
				message: "생성한 토큰이 형식을 어겼다",
				cause: result.error,
			});
		}
		return result.value;
	}

	newOpaque(bytes: number): string {
		if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_OPAQUE_BYTES) {
			throw new PermanentError({
				message: `불투명 값의 바이트 수는 1 이상 ${MAX_OPAQUE_BYTES} 이하의 정수여야 한다: ${bytes}`,
			});
		}
		return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString(
			"base64url",
		);
	}
}
