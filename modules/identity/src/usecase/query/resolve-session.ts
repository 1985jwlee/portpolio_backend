// 세션 해석(S2-1) — 쿠키의 토큰 원문에서 행위자를 찾는다. 없거나 만료됐으면 null.
// 스켈레톤: execute 본문은 아직 없다.
import type { AppError, Clock, QueryHandler, Result } from "@pf/kernel";
import type { Actor } from "../../domain/actor.ts";
import type { SessionLookup } from "../../port/session-lookup.ts";
import type { TokenHasher } from "../../port/token-hasher.ts";
import type { ActorFactory } from "../../service/actor-factory.ts";
import type { AdminPolicy } from "../../service/admin-policy.ts";
import type { SessionPolicy } from "../../service/session-policy.ts";

export type ResolveSessionInput = { readonly rawToken: string | undefined };

export type ResolvedActor = {
	readonly actor: Actor;
	readonly needsTouch: boolean;
};

export type ResolveSessionDeps = {
	readonly lookup: SessionLookup;
	readonly hasher: TokenHasher;
	readonly policy: SessionPolicy;
	readonly admin: AdminPolicy;
	readonly actors: ActorFactory;
	readonly clock: Clock;
};

export class ResolveSession
	implements QueryHandler<ResolveSessionInput, ResolvedActor | null, unknown>
{
	readonly #deps: ResolveSessionDeps;

	constructor(deps: ResolveSessionDeps) {
		this.#deps = deps;
	}

	async execute(
		_ctx: unknown,
		_input: ResolveSessionInput,
	): Promise<Result<ResolvedActor | null, AppError>> {
		throw new Error("not implemented: S2-1 ResolveSession.execute");
	}
}
