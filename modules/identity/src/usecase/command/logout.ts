// 로그아웃(S2-3) — 현재 세션을 만료시키고 쿠키를 지운다. 다시 불러도 같은 결과여야 한다(멱등).
import type { TxContext, UnitOfWork } from "@pf/db";
import {
	type AppError,
	type AuditActorRole,
	type AuditWriter,
	type CommandHandler,
	Result,
} from "@pf/kernel";
import type { Actor } from "../../domain/actor.ts";
import type { SessionRepository } from "../../port/session-repository.ts";
import { captureAppError } from "../capture-app-error.ts";
import type { CookieSpec } from "../cookie-spec.ts";

export type LogoutInput = {
	/** 감사 행의 추적 식별자 — 호출자가 넘긴다. */
	readonly traceId: string;
};

export type LogoutDone = { readonly clearCookie: CookieSpec };

export type LogoutDeps = {
	readonly uow: UnitOfWork;
	readonly sessions: SessionRepository;
	readonly audit: AuditWriter<TxContext>;
	readonly cookieName: string;
};

function roleOf(ctx: Actor): AuditActorRole {
	if (ctx.kind === "anonymous") {
		return "anonymous";
	}
	return ctx.isAdmin ? "admin" : "user";
}

export class Logout
	implements CommandHandler<LogoutInput, LogoutDone, Actor | undefined>
{
	readonly #deps: LogoutDeps;

	constructor(deps: LogoutDeps) {
		this.#deps = deps;
	}

	async execute(
		ctx: Actor | undefined,
		input: LogoutInput,
	): Promise<Result<LogoutDone, AppError>> {
		const { uow, sessions, audit, cookieName } = this.#deps;
		const done: LogoutDone = {
			clearCookie: { name: cookieName, value: "", maxAgeSeconds: 0 },
		};
		// 세션이 없으면 지울 것이 없다 — tx 없이 쿠키 삭제 지시만 돌려준다.
		if (ctx === undefined) {
			return Result.ok(done);
		}
		const expired = await uow.run(
			(tx) =>
				captureAppError(async () => {
					// 이미 만료된 세션이면 false — 감사를 남기지 않아 두 번째 호출이 같은 결과(부수효과 없음)가 된다.
					const changed = await sessions.expireNow(tx, ctx.sessionId, tx.now);
					if (changed) {
						await audit.record(tx, {
							category: "auth",
							action: "logout",
							actorRole: roleOf(ctx),
							actorKey: ctx.actorKey.value,
							outcome: "success",
							traceId: input.traceId,
							detail: {},
						});
					}
				}),
			{ name: "identity.logout" },
		);
		return expired.ok ? Result.ok(done) : expired;
	}
}
