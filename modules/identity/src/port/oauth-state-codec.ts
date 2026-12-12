// OAuth state 쿠키 봉인·개봉 포트 — DB 표를 건드리지 않는다. HMAC 이 Web Crypto 라 둘 다 비동기다.
import type { Instant, Result } from "@pf/kernel";
import type {
	OAuthStateExpiredError,
	OAuthStateInvalidError,
} from "../domain/errors.ts";

export type OAuthStatePayload = {
	readonly state: string;
	readonly verifier: string;
	readonly returnTo: string;
	/** 만료 시각(Unix 초). */
	readonly exp: number;
};

export type OAuthStateError = OAuthStateInvalidError | OAuthStateExpiredError;

export interface OAuthStateCodec {
	seal(payload: OAuthStatePayload): Promise<string>;
	/**
	 * 쿠키 값을 풀어 페이로드를 돌려준다. 값이 없거나 서명이 틀리거나 형식이 깨졌거나 `expectedState`(콜백 쿼리의 state)가
	 * 봉인된 state 와 다르면 `OAuthStateInvalidError`, 만료 시각이 지났으면 `OAuthStateExpiredError` 다.
	 */
	open(
		cookieValue: string | undefined,
		expectedState: string | undefined,
		now: Instant,
	): Promise<Result<OAuthStatePayload, OAuthStateError>>;
}
