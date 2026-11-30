import {
	type AppError,
	type Clock,
	type CommandHandler,
	ConflictError,
	type IdGenerator,
	PermanentError,
	Result,
} from "@pf/kernel";
import type { RawSessionToken } from "../../domain/raw-session-token";
import { Session } from "../../domain/session";
import { SessionId } from "../../domain/session-id";
import type { SessionRepository } from "../../port/session-repository";
import type { TokenGenerator } from "../../port/token-generator";
import type { TokenHasher } from "../../port/token-hasher";
import type { SessionPolicy } from "../../service/session-policy";
import { captureAppError } from "../capture-app-error";

export type IssueAnonymousSessionDeps = {
	readonly repository: SessionRepository;
	readonly tokenGenerator: TokenGenerator;
	readonly tokenHasher: TokenHasher;
	readonly policy: SessionPolicy;
	readonly clock: Clock;
	readonly idGenerator: IdGenerator;
	/** 쿠키 이름 — 조립 루트가 설정에서 받아 넘긴다. */
	readonly cookieName: string;
};

/** 발급 결과. 쿠키 값은 원문이라 호출자가 직렬화 순간에만 `reveal()` 한다. */
export type IssuedSession = {
	readonly session: Session;
	readonly cookie: {
		readonly name: string;
		readonly value: RawSessionToken;
		readonly maxAgeSeconds: number;
	};
};

/**
 * 익명 세션을 발급한다. 토큰 원문은 저장하지 않고 해시만 저장한다.
 * 해시·id 충돌이면 새 토큰·새 id 로 한 번만 다시 시도하고, 또 충돌하면 `PermanentError` 다.
 */
export class IssueAnonymousSession
	implements CommandHandler<void, IssuedSession>
{
	readonly #deps: IssueAnonymousSessionDeps;

	constructor(deps: IssueAnonymousSessionDeps) {
		this.#deps = deps;
	}

	async execute(): Promise<Result<IssuedSession, AppError>> {
		const first = await this.#issueOnce();
		if (first.ok || !(first.error instanceof ConflictError)) {
			return first;
		}
		const second = await this.#issueOnce();
		if (second.ok || !(second.error instanceof ConflictError)) {
			return second;
		}
		return Result.err(
			new PermanentError({
				message: "세션 발급이 두 번 연속 충돌했다",
				cause: second.error,
			}),
		);
	}

	async #issueOnce(): Promise<Result<IssuedSession, AppError>> {
		const {
			repository,
			tokenGenerator,
			tokenHasher,
			policy,
			clock,
			idGenerator,
			cookieName,
		} = this.#deps;
		const token = tokenGenerator.newToken();
		const now = clock.now();
		const session = Session.of({
			id: SessionId.of(idGenerator.next()),
			tokenHash: tokenHasher.hash(token),
			userId: null,
			createdAt: now,
			lastSeenAt: now,
			expiresAt: policy.expiresAtFrom(now),
		});
		const added = await captureAppError(() => repository.add(session));
		if (!added.ok) {
			return added;
		}
		return Result.ok({
			session,
			cookie: {
				name: cookieName,
				value: token,
				maxAgeSeconds: policy.cookieMaxAgeSeconds,
			},
		});
	}
}
