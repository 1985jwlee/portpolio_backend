import type { RawSessionToken } from "../domain/raw-session-token";

/** 토큰·불투명 값의 출처. 구현은 CSPRNG 를 쓴다. */
export interface TokenGenerator {
	/** 세션 토큰 원문 — 32바이트를 base64url 43자로 쓴다. */
	newToken(): RawSessionToken;
	/** 불투명 값(OAuth state 등) — `bytes` 바이트를 base64url 로 쓴다. `bytes` 는 1 이상 65536 이하의 정수여야 한다. */
	newOpaque(bytes: number): string;
}
