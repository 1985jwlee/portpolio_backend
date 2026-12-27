// identity 오류 — 코드는 F10 §2.4 가 정한 값으로 고정한다(호출자가 바꾸지 못한다).
import {
	type AppErrorOptions,
	GithubUpstreamError,
	UnauthenticatedError,
	ValidationError,
} from "@pf/kernel";

type FixedCodeOptions = Omit<AppErrorOptions, "code">;

export class OAuthStateInvalidError extends ValidationError {
	constructor(options?: FixedCodeOptions) {
		super({ ...options, code: "oauth_state_invalid" });
	}
}

export class OAuthStateExpiredError extends ValidationError {
	constructor(options?: FixedCodeOptions) {
		super({ ...options, code: "oauth_state_expired" });
	}
}

/** 표시 이름이 어느 규칙에 걸렸는지. `type` 은 본문 스키마가 먼저 막아 HTTP 로는 나가지 않는다. */
export type DisplayNameRule =
	| "type"
	| "control"
	| "invisible"
	| "edge_space"
	| "repeated_space"
	| "length";

export class InvalidDisplayNameError extends ValidationError {
	readonly rule: DisplayNameRule;

	constructor(rule: DisplayNameRule) {
		// 입력 원문은 싣지 않는다 — 고정 문자열인 규칙 이름만 남긴다.
		super({
			code: "invalid_display_name",
			message: "표시 이름이 규칙에 맞지 않는다",
			details: { rule },
		});
		this.rule = rule;
	}
}

export class LoginRequiredError extends UnauthenticatedError {
	constructor(options?: FixedCodeOptions) {
		super({ ...options, code: "login_required" });
	}
}

export class GithubUnavailableError extends GithubUpstreamError {
	constructor(options?: FixedCodeOptions) {
		super({ ...options, code: "github_unavailable" });
	}
}

export class GithubRejectedError extends GithubUpstreamError {
	constructor(options?: FixedCodeOptions) {
		super({ ...options, code: "github_rejected" });
	}
}

/** GitHub 가 돌려준 오류 코드 중 감사 `detail.providerError` 로 남겨도 되는 고정 열거. 이 밖은 `other` 다. */
export type GithubProviderError =
	| "access_denied"
	| "redirect_uri_mismatch"
	| "application_suspended"
	| "incorrect_client_credentials"
	| "bad_verification_code"
	| "unverified_user_email"
	| "other";

const KNOWN_PROVIDER_ERRORS: ReadonlySet<string> = new Set<GithubProviderError>(
	[
		"access_denied",
		"redirect_uri_mismatch",
		"application_suspended",
		"incorrect_client_credentials",
		"bad_verification_code",
		"unverified_user_email",
	],
);

/**
 * GitHub 오류 문자열(콜백 쿼리 `error`, 토큰 교환 응답의 `error`)을 고정 열거로 바꾼다.
 * 입력은 공격자가 콜백 URL 에 넣을 수 있는 자리라 대소문자·공백을 고치지 않고 정확히 같은 문자열만 받는다.
 */
export function githubProviderErrorOf(raw: unknown): GithubProviderError {
	if (typeof raw === "string" && KNOWN_PROVIDER_ERRORS.has(raw)) {
		// SAFETY: 위 집합은 GithubProviderError 의 값(other 제외)만 담는다.
		return raw as GithubProviderError;
	}
	return "other";
}
