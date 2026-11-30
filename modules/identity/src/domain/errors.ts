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

export class InvalidDisplayNameError extends ValidationError {
	constructor(options?: FixedCodeOptions) {
		super({ ...options, code: "invalid_display_name" });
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
