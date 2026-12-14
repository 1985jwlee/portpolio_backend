// 프로필 수정(S2-3) — 로그인 사용자의 표시 이름을 바꾼다.
// 트랜잭션은 멱등 데코레이터(`Idempotent`)가 열어 넘긴다 — 선점·본문·완료가 한 tx 라 이 본문은 tx 를 받는다.
import type { TxContext } from "@pf/db";
import { type AppError, Result } from "@pf/kernel";
import { type Actor, AdminActor, UserActor } from "../../domain/actor.ts";
import { DisplayName } from "../../domain/display-name.ts";
import {
	InvalidDisplayNameError,
	LoginRequiredError,
} from "../../domain/errors.ts";
import type { UserRepository } from "../../port/user-repository.ts";
import { captureAppError } from "../capture-app-error.ts";
import type { MeView } from "../query/get-me.ts";

export type UpdateProfileInput = { readonly displayName: string };

export type UpdateProfileDeps = {
	readonly users: UserRepository;
};

export class UpdateProfile {
	readonly #deps: UpdateProfileDeps;

	constructor(deps: UpdateProfileDeps) {
		this.#deps = deps;
	}

	async executeIn(
		tx: TxContext,
		ctx: Actor,
		input: UpdateProfileInput,
	): Promise<Result<MeView, AppError>> {
		// 가드가 익명을 막아도 userId 를 얻으려면 여기서 좁혀야 한다(AdminActor 는 UserActor 의 하위가 아니다).
		if (!(ctx instanceof UserActor || ctx instanceof AdminActor)) {
			return Result.err(new LoginRequiredError());
		}
		const name = DisplayName.create(input.displayName);
		if (!name.ok) {
			// 원문은 싣지 않는다 — 어느 규칙에 걸렸는지만 남긴다.
			return Result.err(
				new InvalidDisplayNameError({ details: name.error.details }),
			);
		}
		const updated = await captureAppError(() =>
			this.#deps.users.updateDisplayName(tx, ctx.userId, name.value),
		);
		if (!updated.ok) {
			return updated;
		}
		// 행이 없다 — 세션은 살아 있는데 계정이 사라졌다.
		if (updated.value === null) {
			return Result.err(new LoginRequiredError());
		}
		return Result.ok({
			kind: "user",
			userId: ctx.userId.value,
			displayName: updated.value.displayName.value,
			isAdmin: ctx.isAdmin,
		});
	}
}
