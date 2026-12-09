// 내 정보 조회(S2-2) — 행위자의 표시 이름·관리자 여부를 돌려준다.
import { type AppError, type QueryHandler, Result } from "@pf/kernel";
import { type Actor, AdminActor, UserActor } from "../../domain/actor.ts";
import type { AnonymousNamePolicy } from "../../service/anonymous-name-policy.ts";

export type MeView = {
	readonly kind: "anonymous" | "user";
	// 응답 직렬화용 원시값이다 — githubId(bigint)는 싣지 않는다(JSON.stringify 가 던진다).
	readonly userId?: string;
	readonly displayName: string;
	readonly isAdmin: boolean;
	readonly locale?: string;
};

export type GetMeDeps = {
	readonly anonymousNames: AnonymousNamePolicy;
};

export class GetMe implements QueryHandler<void, MeView, Actor> {
	readonly #deps: GetMeDeps;

	constructor(deps: GetMeDeps) {
		this.#deps = deps;
	}

	async execute(ctx: Actor): Promise<Result<MeView, AppError>> {
		// AdminActor 는 UserActor 의 하위가 아니라 둘 다 본다.
		if (ctx instanceof UserActor || ctx instanceof AdminActor) {
			return Result.ok({
				kind: "user",
				userId: ctx.userId.value,
				displayName: ctx.displayName.value,
				isAdmin: ctx.isAdmin,
			});
		}
		return Result.ok({
			kind: "anonymous",
			displayName: this.#deps.anonymousNames.nameFor(ctx.sessionId).value,
			isAdmin: false,
		});
	}
}
