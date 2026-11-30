// 세션 갱신(S2-1) — 마지막 사용 시각과 만료를 미룬다. 갱신했으면 true.
// 스켈레톤: execute 본문은 아직 없다.
import type { UnitOfWork } from "@pf/db";
import type { AppError, CommandHandler, Result } from "@pf/kernel";
import type { SessionId } from "../../domain/session.ts";
import type { SessionRepository } from "../../port/session-repository.ts";
import type { SessionPolicy } from "../../service/session-policy.ts";

export type TouchSessionInput = { readonly sessionId: SessionId };

export type TouchSessionDeps = {
	readonly uow: UnitOfWork;
	readonly sessions: SessionRepository;
	readonly policy: SessionPolicy;
};

export class TouchSession
	implements CommandHandler<TouchSessionInput, boolean, unknown>
{
	readonly #deps: TouchSessionDeps;

	constructor(deps: TouchSessionDeps) {
		this.#deps = deps;
	}

	async execute(
		_ctx: unknown,
		_input: TouchSessionInput,
	): Promise<Result<boolean, AppError>> {
		throw new Error("not implemented: S2-1 TouchSession.execute");
	}
}
