// OAuth state 쿠키 봉인·개봉 포트 — DB 표를 건드리지 않는다.
import type { Instant, Result } from "@pf/kernel";
import type {
	OAuthStateExpiredError,
	OAuthStateInvalidError,
} from "../domain/errors.ts";

export type OAuthStatePayload = {
	readonly state: string;
	readonly verifier: string;
	readonly returnTo: string;
	readonly exp: number;
};

export type OAuthStateError = OAuthStateInvalidError | OAuthStateExpiredError;

export interface OAuthStateCodec {
	seal(payload: OAuthStatePayload): string;
	open(
		cookieValue: string,
		now: Instant,
	): Result<OAuthStatePayload, OAuthStateError>;
}
