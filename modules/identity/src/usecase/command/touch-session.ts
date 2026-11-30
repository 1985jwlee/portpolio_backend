import type { AppError, Clock, CommandHandler, Result } from "@pf/kernel";
import type { SessionId } from "../../domain/session-id";
import type { SessionRepository } from "../../port/session-repository";
import type { SessionPolicy } from "../../service/session-policy";
import { captureAppError } from "../capture-app-error";

export type TouchSessionDeps = {
	readonly repository: SessionRepository;
	readonly policy: SessionPolicy;
	readonly clock: Clock;
};

/**
 * 세션의 마지막 사용·만료를 옮긴다. 갱신했으면 true, 간격이 안 찼거나 이미 만료·부재면 false 다.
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
		const { repository, policy, clock } = this.#deps;
		const now = clock.now();
		return captureAppError(() =>
			repository.touchIfStale(
				input.sessionId,
				now,
				policy.expiresAtFrom(now),
				policy.touchIntervalMs,
			),
		);
	}
}
