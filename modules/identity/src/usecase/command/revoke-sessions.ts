// 세션 폐기(S2-6, ID-11) — 범위의 활성 세션을 만료시키고 감사 행을 같은 트랜잭션에 남긴다. dryRun 이면 센다.
import type { TxContext, UnitOfWork } from "@pf/db";
import type {
	AppError,
	AuditEntry,
	AuditWriter,
	CommandHandler,
	Result,
	Uuid,
} from "@pf/kernel";
import type { RevokeScope } from "../../domain/session";
import type { SessionRepository } from "../../port/session-repository.ts";
import { captureAppError } from "../capture-app-error.ts";

// 기본 문장 제한(5초)은 사람이 기다리는 HTTP 요청용이다. 사고 때 한 번 도는 일괄 폐기가 거기 걸리면 다시 돌려도 같은 자리에서 실패한다.
// 측정값이 아니라 넉넉히 잡은 값이다. 무제한으로 두지 않는 것은 잘못 걸린 명령이 행 잠금을 계속 쥐지 않게 하려는 것이다.
const REVOKE_STATEMENT_TIMEOUT_MS = 60_000;

/** 감사 행의 대상 — 전체 폐기는 대상이 없다. id 는 `detail` 이 아니라 대상 열에 싣는다. */
function targetOf(
	scope: RevokeScope,
): Pick<AuditEntry, "targetType" | "targetId"> {
	switch (scope.kind) {
		case "all":
			return {};
		case "user":
			return { targetType: "user", targetId: scope.userId };
		case "session":
			return { targetType: "session", targetId: scope.sessionId };
	}
}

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
	readonly #deps: RevokeSessionsDeps;

	constructor(deps: RevokeSessionsDeps) {
		this.#deps = deps;
	}

	async execute(
		_ctx: unknown,
		input: RevokeInput,
	): Promise<Result<RevokeResult, AppError>> {
		const { uow, sessions, audit } = this.#deps;
		const { scope, dryRun, traceId } = input;
		return uow.run(
			(tx) =>
				captureAppError(async () => {
					// dry-run 은 세기만 한다 — 감사 행도 남기지 않는다(F16 §11).
					if (dryRun) {
						return {
							count: await sessions.countActive(tx, scope, tx.now),
						};
					}
					const count = await sessions.expireWhere(tx, scope, tx.now);
					// 0건이어도 남긴다 — 사고 때는 "언제 명령을 돌렸는가"도 증거다.
					await audit.record(tx, {
						category: "admin",
						action: "sessions_revoked",
						actorRole: "system",
						...targetOf(scope),
						outcome: "success",
						traceId,
						detail: { scope: scope.kind, count },
					});
					return { count };
				}),
			{
				name: "identity.revoke_sessions",
				timeoutMs: REVOKE_STATEMENT_TIMEOUT_MS,
			},
		);
	}
}
