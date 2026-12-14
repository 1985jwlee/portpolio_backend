// GitHub 로그인 시작(S2-3) — state·PKCE 를 만들어 GitHub 로 보낼 주소와 state 쿠키를 돌려준다.
import {
	type AppError,
	type Clock,
	type CommandHandler,
	Result,
} from "@pf/kernel";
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

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
// state 쿠키 수명 — 사용자가 GitHub 에서 승인하는 데 걸리는 시간이다.
const STATE_TTL_SECONDS = 600;
const STATE_BYTES = 16;
// 32바이트의 base64url 은 항상 43자 [A-Za-z0-9_-] 라 RFC 7636 §4.1 의 verifier 규격(43~128자, unreserved)을 만족한다.
const VERIFIER_BYTES = 32;

export class BeginGithubLogin
	implements CommandHandler<BeginGithubLoginInput, LoginRedirect, unknown>
{
	readonly #deps: BeginGithubLoginDeps;

	constructor(deps: BeginGithubLoginDeps) {
		this.#deps = deps;
	}

	async execute(
		_ctx: unknown,
		input: BeginGithubLoginInput,
	): Promise<Result<LoginRedirect, AppError>> {
		const { codec, pkce, sanitizer, tokens, clock, github, oauthCookieName } =
			this.#deps;
		const state = tokens.newOpaque(STATE_BYTES);
		const verifier = tokens.newOpaque(VERIFIER_BYTES);
		const challenge = await pkce.challengeOf(verifier);
		const exp = Math.floor(clock.now().getTime() / 1000) + STATE_TTL_SECONDS;
		const sealed = await codec.seal({
			state,
			verifier,
			returnTo: sanitizer.sanitize(input.returnTo),
			exp,
		});
		// scope 는 보내지 않는다 — 공개 프로필(id·login·avatar)만 읽는다.
		const query = new URLSearchParams({
			client_id: github.clientId,
			redirect_uri: github.redirectUri,
			state,
			code_challenge: challenge,
			code_challenge_method: "S256",
		});
		return Result.ok({
			location: `${AUTHORIZE_URL}?${query.toString()}`,
			cookie: {
				name: oauthCookieName,
				value: sealed,
				maxAgeSeconds: STATE_TTL_SECONDS,
			},
		});
	}
}
