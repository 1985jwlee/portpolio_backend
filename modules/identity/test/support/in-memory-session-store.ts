// 시험용 세션 저장소 — SessionRepository 와 SessionLookup 을 한 객체로 구현한다.
// 운영 구현(Pg)과 같은 계약 스위트(session-store-contract.ts)를 통과하는 가장 단순한 구현이다.

import type { TxContext } from "@pf/db";
import type { Instant } from "@pf/kernel";
import { ConflictError } from "@pf/kernel";
import { type RevokeScope, Session } from "../../src/domain/session";
import type { SessionId } from "../../src/domain/session-id";
import type { TokenHash } from "../../src/domain/token-hash";
import type { UserAccount } from "../../src/domain/user-account";
import type {
	SessionLookup,
	SessionWithUser,
} from "../../src/port/session-lookup";
import type { SessionRepository } from "../../src/port/session-repository";

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

export class InMemorySessionStore implements SessionRepository, SessionLookup {
	readonly #sessions = new Map<string, Session>();
	readonly #users = new Map<string, UserAccount>();
	#fault: Error | null = null;

	/** 다음 포트 호출 한 번이 이 오류를 던진다 — 장애 주입. */
	failNextWith(error: Error): void {
		this.#fault = error;
	}

	/** 로그인 세션이 가리킬 사용자 행을 심는다. */
	seedUser(user: UserAccount): void {
		this.#users.set(user.id.value, user);
	}

	// tx 는 쓰지 않는다 — 메모리에는 트랜잭션이 없다.
	async add(_tx: TxContext, session: Session): Promise<void> {
		this.#throwIfFaulted();
		for (const stored of this.#sessions.values()) {
			if (
				stored.id.equals(session.id) ||
				stored.tokenHash.equals(session.tokenHash)
			) {
				throw new ConflictError({ message: "세션 id 또는 token_hash 충돌" });
			}
		}
		this.#sessions.set(session.id.value, session);
	}

	async touchIfStale(
		_tx: TxContext,
		id: SessionId,
		now: Instant,
		newExpiresAt: Instant,
		intervalMs: number,
	): Promise<boolean> {
		this.#throwIfFaulted();
		const stored = this.#sessions.get(id.value);
		if (stored === undefined) {
			return false;
		}
		// 계약: last_seen_at <= now - interval AND expires_at > now
		const stale = stored.needsTouch(now, intervalMs);
		const alive = !stored.isExpired(now);
		if (!(stale && alive)) {
			return false;
		}
		this.#sessions.set(
			id.value,
			stored.touch(now, newExpiresAt.getTime() - now.getTime()),
		);
		return true;
	}

	async expireNow(
		_tx: TxContext,
		id: SessionId,
		now: Instant,
	): Promise<boolean> {
		this.#throwIfFaulted();
		const stored = this.#sessions.get(id.value);
		if (stored === undefined || stored.isExpired(now)) {
			return false;
		}
		// 계약: expires_at = now 그리고 last_seen_at = now
		this.#sessions.set(
			id.value,
			Session.of({
				id: stored.id,
				tokenHash: stored.tokenHash,
				userId: stored.userId,
				createdAt: stored.createdAt,
				lastSeenAt: now,
				expiresAt: now,
			}),
		);
		return true;
	}

	async expireWhere(
		tx: TxContext,
		scope: RevokeScope,
		now: Instant,
	): Promise<number> {
		this.#throwIfFaulted();
		const targets = this.#activeInScope(scope, now);
		for (const stored of targets) {
			await this.expireNow(tx, stored.id, now);
		}
		return targets.length;
	}

	async countActive(
		_tx: TxContext,
		scope: RevokeScope,
		now: Instant,
	): Promise<number> {
		this.#throwIfFaulted();
		return this.#activeInScope(scope, now).length;
	}

	#activeInScope(scope: RevokeScope, now: Instant): Session[] {
		return [...this.#sessions.values()].filter(
			(stored) =>
				!stored.isExpired(now) &&
				(scope.kind === "all" ||
					(scope.kind === "user"
						? stored.userId?.value === scope.userId
						: stored.id.value === scope.sessionId)),
		);
	}

	async findWithUserByTokenHash(
		hash: TokenHash,
	): Promise<SessionWithUser | null> {
		this.#throwIfFaulted();
		for (const session of this.#sessions.values()) {
			if (session.tokenHash.equals(hash)) {
				const user =
					session.userId === null
						? null
						: (this.#users.get(session.userId.value) ?? null);
				return { session, user };
			}
		}
		return null;
	}

	/** 저장된 모든 행을 문자열로 낸다 — "저장소 어디에도 토큰 원문이 없다" 를 부분 문자열로 확인하는 데 쓴다. */
	serialized(): string {
		return [...this.#sessions.values()]
			.map((s) =>
				JSON.stringify({
					id: s.id.value,
					tokenHash: hex(s.tokenHash.toBytes()),
					userId: s.userId?.value ?? null,
					createdAt: s.createdAt.toISOString(),
					lastSeenAt: s.lastSeenAt.toISOString(),
					expiresAt: s.expiresAt.toISOString(),
				}),
			)
			.join("\n");
	}

	get size(): number {
		return this.#sessions.size;
	}

	#throwIfFaulted(): void {
		if (this.#fault !== null) {
			const error = this.#fault;
			this.#fault = null;
			throw error;
		}
	}
}
