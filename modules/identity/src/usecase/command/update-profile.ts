// 프로필 수정(S2-3) — 로그인 사용자의 표시 이름을 바꾼다.
// 스켈레톤: execute 본문은 아직 없다.
import type { UnitOfWork } from "@pf/db";
import type { AppError, CommandHandler, Result } from "@pf/kernel";
import type { Actor } from "../../domain/actor.ts";
import type { UserRepository } from "../../port/user-repository.ts";
import type { MeView } from "../query/get-me.ts";

export type UpdateProfileInput = { readonly displayName: string };

export type UpdateProfileDeps = {
	readonly uow: UnitOfWork;
	readonly users: UserRepository;
};

export class UpdateProfile
	implements CommandHandler<UpdateProfileInput, MeView, Actor>
{
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #deps: UpdateProfileDeps;

	constructor(deps: UpdateProfileDeps) {
		this.#deps = deps;
	}

	async execute(
		_ctx: Actor,
		_input: UpdateProfileInput,
	): Promise<Result<MeView, AppError>> {
		throw new Error("not implemented: S2-3 UpdateProfile.execute");
	}
}
