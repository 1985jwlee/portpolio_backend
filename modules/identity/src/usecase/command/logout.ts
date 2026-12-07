// 로그아웃(S2-3) — 현재 세션을 만료시키고 쿠키를 지운다. 다시 불러도 같은 결과여야 한다(멱등).
// 스켈레톤: execute 본문은 아직 없다.
import type { UnitOfWork } from "@pf/db";
import type { AppError, CommandHandler, Result } from "@pf/kernel";
import type { Actor } from "../../domain/actor.ts";
import type { SessionRepository } from "../../port/session-repository.ts";
import type { CookieSpec } from "../cookie-spec.ts";

export type LogoutDone = { readonly clearCookie: CookieSpec };

export type LogoutDeps = {
	readonly uow: UnitOfWork;
	readonly sessions: SessionRepository;
	readonly cookieName: string;
};

export class Logout implements CommandHandler<void, LogoutDone, Actor> {
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #deps: LogoutDeps;

	constructor(deps: LogoutDeps) {
		this.#deps = deps;
	}

	async execute(_ctx: Actor): Promise<Result<LogoutDone, AppError>> {
		throw new Error("not implemented: S2-3 Logout.execute");
	}
}
