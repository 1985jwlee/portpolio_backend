// GitHub 로그인 시작(S2-3) — state·PKCE 를 만들어 GitHub 로 보낼 주소와 state 쿠키를 돌려준다.
// 스켈레톤: execute 본문은 아직 없다.
import type { AppError, Clock, CommandHandler, Result } from "@pf/kernel";
import type { OAuthStateCodec } from "../../port/oauth-state-codec.ts";
import type { TokenGenerator } from "../../port/token-generator.ts";
import type { PkceService } from "../../service/pkce-service.ts";
import type { ReturnToSanitizer } from "../../service/return-to-sanitizer.ts";
import type { CookieSpec } from "../cookie-spec.ts";

export type BeginGithubLoginInput = { readonly returnTo: string | undefined };

export type LoginRedirect = {
	readonly location: string;
	readonly cookie: CookieSpec;
};

export type BeginGithubLoginDeps = {
	readonly codec: OAuthStateCodec;
	readonly pkce: PkceService;
	readonly sanitizer: ReturnToSanitizer;
	readonly tokens: TokenGenerator;
	readonly clock: Clock;
	readonly github: { readonly clientId: string; readonly redirectUri: string };
	readonly oauthCookieName: string;
};

export class BeginGithubLogin
	implements CommandHandler<BeginGithubLoginInput, LoginRedirect, unknown>
{
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #deps: BeginGithubLoginDeps;

	constructor(deps: BeginGithubLoginDeps) {
		this.#deps = deps;
	}

	async execute(
		_ctx: unknown,
		_input: BeginGithubLoginInput,
	): Promise<Result<LoginRedirect, AppError>> {
		throw new Error("not implemented: S2-3 BeginGithubLogin.execute");
	}
}
