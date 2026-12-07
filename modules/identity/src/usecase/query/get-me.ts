// 내 정보 조회(S2-2) — 행위자의 표시 이름·관리자 여부를 돌려준다.
// 스켈레톤: execute 본문은 아직 없다.
import type { AppError, QueryHandler, Result } from "@pf/kernel";
import type { Actor } from "../../domain/actor.ts";
import type { UserId } from "../../domain/user-id";
import type { AdminPolicy } from "../../service/admin-policy.ts";
import type { AnonymousNamePolicy } from "../../service/anonymous-name-policy.ts";

export type MeView = {
	readonly kind: "anonymous" | "user";
	readonly userId?: UserId;
	readonly displayName: string;
	readonly isAdmin: boolean;
	readonly locale?: string;
};

export type GetMeDeps = {
	readonly anonymousNames: AnonymousNamePolicy;
	readonly admin: AdminPolicy;
};

export class GetMe implements QueryHandler<void, MeView, Actor> {
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #deps: GetMeDeps;

	constructor(deps: GetMeDeps) {
		this.#deps = deps;
	}

	async execute(_ctx: Actor): Promise<Result<MeView, AppError>> {
		throw new Error("not implemented: S2-2 GetMe.execute");
	}
}
