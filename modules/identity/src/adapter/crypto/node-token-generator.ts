import { PermanentError } from "@pf/kernel";
import { RawSessionToken } from "../../domain/raw-session-token";
import type { TokenGenerator } from "../../port/token-generator";

const TOKEN_BYTES = 32;

/** 32바이트 CSPRNG 를 base64url(패딩 없음) 43자로 쓴 토큰을 낸다. */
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
}
