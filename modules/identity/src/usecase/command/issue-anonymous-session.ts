// 익명 세션 발급(S2-1) — 쿠키가 없거나 만료됐을 때 새 익명 세션을 만든다.
// 스켈레톤: execute 본문은 아직 없다.
import type { UnitOfWork } from "@pf/db";
import type { AppError, CommandHandler, IdGenerator, Result } from "@pf/kernel";
import type { Session } from "../../domain/session.ts";
import type { SessionRepository } from "../../port/session-repository.ts";
import type { TokenGenerator } from "../../port/token-generator.ts";
import type { TokenHasher } from "../../port/token-hasher.ts";
import type { SessionPolicy } from "../../service/session-policy.ts";
import type { CookieSpec } from "../cookie-spec.ts";

export type IssuedSession = {
	readonly session: Session;
	readonly cookie: CookieSpec;
};

export type IssueAnonymousSessionDeps = {
	readonly uow: UnitOfWork;
	readonly sessions: SessionRepository;
	readonly tokens: TokenGenerator;
	readonly hasher: TokenHasher;
	readonly policy: SessionPolicy;
	readonly ids: IdGenerator;
	readonly cookieName: string;
};

export class IssueAnonymousSession
	implements CommandHandler<void, IssuedSession, unknown>
{
	readonly #deps: IssueAnonymousSessionDeps;

	constructor(deps: IssueAnonymousSessionDeps) {
		this.#deps = deps;
	}

	async execute(_ctx: unknown): Promise<Result<IssuedSession, AppError>> {
		throw new Error("not implemented: S2-1 IssueAnonymousSession.execute");
	}
}
