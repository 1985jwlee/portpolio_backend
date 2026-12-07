// GitHub 로그인 완료(S2-3) — 콜백을 검증하고 계정을 만들거나 갱신해 로그인 세션을 발급한다.
// 스켈레톤: execute 본문은 아직 없다.
import type { UnitOfWork } from "@pf/db";
import type {
	AppError,
	Clock,
	CommandHandler,
	IdGenerator,
	Result,
} from "@pf/kernel";
import type { SessionId } from "../../domain/session-id";
import type { GithubClient } from "../../port/github-client.ts";
import type { OAuthStateCodec } from "../../port/oauth-state-codec.ts";
import type { SessionRepository } from "../../port/session-repository.ts";
import type { TokenGenerator } from "../../port/token-generator.ts";
import type { TokenHasher } from "../../port/token-hasher.ts";
import type { UserRepository } from "../../port/user-repository.ts";
import type { DisplayNamePolicy } from "../../service/display-name-policy.ts";
import type { SessionPolicy } from "../../service/session-policy.ts";
import type { CookieSpec } from "../cookie-spec.ts";

export type CompleteGithubLoginInput = {
	readonly code: string | undefined;
	readonly state: string | undefined;
	readonly error: string | undefined;
	readonly stateCookie: string | undefined;
	readonly previousSessionId: SessionId | undefined;
};

export type LoginDone = {
	readonly redirectTo: string;
	readonly sessionCookie: CookieSpec;
	readonly clearOauthCookie: CookieSpec;
};

export type CompleteGithubLoginDeps = {
	readonly uow: UnitOfWork;
	readonly codec: OAuthStateCodec;
	readonly github: GithubClient;
	readonly users: UserRepository;
	readonly sessions: SessionRepository;
	readonly tokens: TokenGenerator;
	readonly hasher: TokenHasher;
	readonly policy: SessionPolicy;
	readonly displayNames: DisplayNamePolicy;
	readonly ids: IdGenerator;
	readonly clock: Clock;
	readonly cookieNames: { readonly session: string; readonly oauth: string };
};

export class CompleteGithubLogin
	implements CommandHandler<CompleteGithubLoginInput, LoginDone, unknown>
{
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #deps: CompleteGithubLoginDeps;

	constructor(deps: CompleteGithubLoginDeps) {
		this.#deps = deps;
	}

	async execute(
		_ctx: unknown,
		_input: CompleteGithubLoginInput,
	): Promise<Result<LoginDone, AppError>> {
		throw new Error("not implemented: S2-3 CompleteGithubLogin.execute");
	}
}
