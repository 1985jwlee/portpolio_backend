import type { UnitOfWork } from "@pf/db";
import type { AppError, Clock, CommandHandler, Result } from "@pf/kernel";
import type { SessionId } from "../../domain/session-id";
import type { SessionRepository } from "../../port/session-repository";
import type { SessionPolicy } from "../../service/session-policy";
import { captureAppError } from "../capture-app-error";

export type TouchSessionDeps = {
	readonly uow: UnitOfWork;
	readonly repository: SessionRepository;
	readonly policy: SessionPolicy;
	readonly clock: Clock;
};

/**
 * 세션의 마지막 사용·만료를 옮긴다. 갱신했으면 true, 간격이 안 찼거나 이미 만료·부재면 false 다.
 * 호출마다 짧은 트랜잭션 하나(`uow.run`)에서 조건부 UPDATE 한 문장을 실행한다 — 다른 `run` 안에서 부르면 중첩 금지(`PermanentError`)다.
 * 오류는 `Err` 로 돌려준다 — 호출자(가드)가 경고 로그만 남기고 요청은 계속한다(F10 §6).
 */
export class TouchSession
	implements CommandHandler<{ readonly sessionId: SessionId }, boolean>
{
	readonly #deps: TouchSessionDeps;

	constructor(deps: TouchSessionDeps) {
		this.#deps = deps;
	}

	execute(
		_ctx: unknown,
		input: { readonly sessionId: SessionId },
	): Promise<Result<boolean, AppError>> {
		const { uow, repository, policy, clock } = this.#deps;
		const now = clock.now();
		return uow.run(
			(tx) =>
				captureAppError(() =>
					repository.touchIfStale(
						tx,
						input.sessionId,
						now,
						policy.expiresAtFrom(now),
						policy.touchIntervalMs,
					),
				),
			{ name: "identity.touch_session" },
		);
	}
}
