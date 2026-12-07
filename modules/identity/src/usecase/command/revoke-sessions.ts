// 세션 폐기(S2-6, ID-11) — 범위의 활성 세션을 만료시키고 감사 행을 같은 트랜잭션에 남긴다. dryRun 이면 센다.
// 스켈레톤: execute 본문은 아직 없다.
import type { TxContext, UnitOfWork } from "@pf/db";
import type {
	AppError,
	AuditWriter,
	CommandHandler,
	Result,
	Uuid,
} from "@pf/kernel";
import type { RevokeScope } from "../../domain/session";
import type { SessionRepository } from "../../port/session-repository.ts";

export type RevokeInput = {
	readonly scope: RevokeScope;
	readonly dryRun: boolean;
	/** 감사 행의 추적 식별자 — 호출자가 넘긴다. */
	readonly traceId: Uuid;
};

export type RevokeResult = { readonly count: number };

export type RevokeSessionsDeps = {
	readonly uow: UnitOfWork;
	readonly sessions: SessionRepository;
	readonly audit: AuditWriter<TxContext>;
};

export class RevokeSessions
	implements CommandHandler<RevokeInput, RevokeResult, unknown>
{
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #deps: RevokeSessionsDeps;

	constructor(deps: RevokeSessionsDeps) {
		this.#deps = deps;
	}

	async execute(
		_ctx: unknown,
		_input: RevokeInput,
	): Promise<Result<RevokeResult, AppError>> {
		throw new Error("not implemented: S2-6 RevokeSessions.execute");
	}
}
