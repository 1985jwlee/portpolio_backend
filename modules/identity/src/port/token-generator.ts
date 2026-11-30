import type { RawSessionToken } from "../domain/raw-session-token";

/** 세션 토큰 원문의 출처. 구현은 32바이트 CSPRNG 를 base64url 43자로 쓴다. */
export interface TokenGenerator {
	newToken(): RawSessionToken;
}
