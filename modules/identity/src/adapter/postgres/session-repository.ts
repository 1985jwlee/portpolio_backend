// 세션 저장소의 Postgres 어댑터 — 쓰기(SessionRepository)와 인증 조회(SessionLookup)를 한 클래스가 맡는다.
// S2-1 몫은 `add`·`touchIfStale`·`findWithUserByTokenHash` 셋이다. 쓰기는 각 메서드가 받는 tx.db 로, 조회는 생성자가 받는 읽기 핸들로 한다.
// 드라이버 오류는 비밀 값이 실리지 않은 AppError 로만 밖에 낸다 — `cause` 를 싣지 않는다(아래 toAppError).
import { classifyDbError, type ReadDb, type TxContext } from "@pf/db";
import {
	type AppError,
	ConflictError,
	type Instant,
	PermanentError,
	TransientError,
} from "@pf/kernel";
import { and, count, eq, gt, lte, type SQL } from "drizzle-orm";
import { DisplayName } from "../../domain/display-name";
import { GithubId } from "../../domain/github-id";
import type { RevokeScope } from "../../domain/session";
import { Session } from "../../domain/session";
import { SessionId } from "../../domain/session-id";
import { TokenHash } from "../../domain/token-hash";
import { UserAccount } from "../../domain/user-account";
import { UserId } from "../../domain/user-id";
import type {
	SessionLookup,
	SessionWithUser,
} from "../../port/session-lookup.ts";
import type { SessionRepository } from "../../port/session-repository.ts";
import { session, userAccount } from "./schema.ts";

const UNIQUE_VIOLATION = "23505";

/**
 * 드라이버 오류를 AppError 로 바꾼다. **`cause` 를 싣지 않고 `details` 에도 SQLSTATE·클라이언트 코드 외에는 넣지 않는다.**
 * 이유(실측): Drizzle 은 실패한 질의를 `DrizzleQueryError` 로 감싸며 메시지에 바인드 파라미터를 그대로 싣고(`Uint8Array` 는 10진 쉼표 나열),
 * `PostgresError.detail` 은 23505 면 `Key (token_hash)=(\x…)` 로 해시를 싣는다. `cause` 로 넘기면 UoW·로그로 세션 해시가 샌다.
 */
function toAppError(error: unknown): AppError {
	const { transient, sqlstate, clientCode } = classifyDbError(error);
	if (sqlstate === UNIQUE_VIOLATION) {
		// 이 표의 유일 제약(token_hash)·기본키(id) 위반뿐이다 — 새 토큰·새 id 로 다시 시도할 대상이다.
		return new ConflictError({
			message: "세션 id 또는 token_hash 가 이미 있다",
		});
	}
	const details = {
		...(sqlstate !== undefined && { sqlstate }),
		...(clientCode !== undefined && { clientCode }),
	};
	if (transient) {
		return new TransientError({
			message: "세션 저장소에 일시적으로 닿지 못했다",
			details,
		});
	}
	// FK(23503) 위반도 여기다 — ConflictError 로 바꾸면 발급이 FK 위반에도 재시도한다.
	return new PermanentError({
		message: "세션 저장소 질의가 실패했다",
		details,
	});
}

/** 질의 하나를 실행하고, 드라이버가 던진 것을 비밀이 실리지 않은 AppError 로 바꿔 던진다. */
export async function guarded<T>(query: () => Promise<T>): Promise<T> {
	try {
		return await query();
	} catch (error) {
		throw toAppError(error);
	}
}

/** 손상된 행 — 값·해시를 싣지 않는다(설계 10-identity 해시 로그 금지). */
function corruptRow(what: string): PermanentError {
	return new PermanentError({
		message: `저장된 ${what} 행이 도메인 규칙에 맞지 않는다`,
	});
}

type SessionRow = typeof session.$inferSelect;
type UserRow = typeof userAccount.$inferSelect;

function toSession(row: SessionRow): Session {
	const hash = TokenHash.from(row.tokenHash);
	if (!hash.ok) {
		throw corruptRow("세션");
	}
	return Session.of({
		id: SessionId.of(row.id),
		tokenHash: hash.value,
		userId: row.userId === null ? null : UserId.of(row.userId),
		createdAt: row.createdAt,
		lastSeenAt: row.lastSeenAt,
		expiresAt: row.expiresAt,
	});
}

export function toUser(row: UserRow): UserAccount {
	const githubId = GithubId.from(row.githubId);
	// 저장된 이름은 새 규칙으로 다시 거르지 않는다.
	const displayName = DisplayName.fromStored(row.displayName);
	if (!githubId.ok || !displayName.ok) {
		throw corruptRow("사용자");
	}
	return UserAccount.of({
		id: UserId.of(row.id),
		githubId: githubId.value,
		login: row.login,
		displayName: displayName.value,
		createdAt: row.createdAt,
		lastLoginAt: row.lastLoginAt,
	});
}

/** 범위 안의 살아 있는 세션 — `expireWhere` 와 `countActive` 가 같은 조건을 써야 dry-run 건수가 실제와 갈라지지 않는다. */
function activeInScope(scope: RevokeScope, now: Instant): SQL | undefined {
	const alive = gt(session.expiresAt, now);
	switch (scope.kind) {
		case "all":
			return alive;
		case "user":
			return and(alive, eq(session.userId, scope.userId));
		case "session":
			return and(alive, eq(session.id, scope.sessionId));
		default: {
			// 모르는 범위를 조건 없이 흘리면 전체가 폐기된다 — 컴파일과 실행 양쪽에서 막는다.
			const unhandled: never = scope;
			throw new PermanentError({
				message: "알 수 없는 폐기 범위다",
				cause: unhandled,
			});
		}
	}
}

export class PgSessionRepository implements SessionRepository, SessionLookup {
	readonly #db: ReadDb;

	constructor(db: ReadDb) {
		this.#db = db;
	}

	async add(tx: TxContext, newSession: Session): Promise<void> {
		await guarded(async () => {
			await tx.db.insert(session).values({
				id: newSession.id.value,
				tokenHash: newSession.tokenHash.toBytes(),
				userId: newSession.userId?.value ?? null,
				createdAt: newSession.createdAt,
				lastSeenAt: newSession.lastSeenAt,
				expiresAt: newSession.expiresAt,
			});
		});
	}

	async touchIfStale(
		tx: TxContext,
		id: SessionId,
		now: Instant,
		newExpiresAt: Instant,
		intervalMs: number,
	): Promise<boolean> {
		// 임계 시각은 앱에서 밀리초 산술로 구해 한 값으로 바인드한다 — DB interval 산술을 쓰지 않는다.
		const staleBefore = new Date(now.getTime() - intervalMs);
		// 경계: last_seen_at 은 `<=`(포함), expires_at 은 `>`(엄격 — 만료 시각이 now 와 같으면 이미 만료다, Session.isExpired 와 같은 판정).
		// 조건 판정과 갱신이 한 문장이라 동시 두 갱신 중 하나만 1행을 돌려받는다(READ COMMITTED 의 갱신 시 WHERE 재평가).
		const touched = await guarded(() =>
			tx.db
				.update(session)
				.set({ lastSeenAt: now, expiresAt: newExpiresAt })
				.where(
					and(
						eq(session.id, id.value),
						lte(session.lastSeenAt, staleBefore),
						gt(session.expiresAt, now),
					),
				)
				.returning({ id: session.id }),
		);
		return touched.length === 1;
	}

	async expireNow(
		tx: TxContext,
		id: SessionId,
		now: Instant,
	): Promise<boolean> {
		// 조건 판정과 갱신이 한 문장이다. last_seen_at 도 now 로 써서, 같은 세션의 늦은 touchIfStale(조건: last_seen_at <= now - 간격)이 거짓이 되게 한다.
		const expired = await guarded(() =>
			tx.db
				.update(session)
				.set({ expiresAt: now, lastSeenAt: now })
				.where(and(eq(session.id, id.value), gt(session.expiresAt, now)))
				.returning({ id: session.id }),
		);
		return expired.length === 1;
	}

	async expireWhere(
		tx: TxContext,
		scope: RevokeScope,
		now: Instant,
	): Promise<number> {
		const expired = await guarded(() =>
			tx.db
				.update(session)
				.set({ expiresAt: now, lastSeenAt: now })
				.where(activeInScope(scope, now))
				.returning({ id: session.id }),
		);
		return expired.length;
	}

	async countActive(
		tx: TxContext,
		scope: RevokeScope,
		now: Instant,
	): Promise<number> {
		const rows = await guarded(() =>
			tx.db
				.select({ active: count() })
				.from(session)
				.where(activeInScope(scope, now)),
		);
		return rows[0]?.active ?? 0;
	}

	async findWithUserByTokenHash(
		hash: TokenHash,
	): Promise<SessionWithUser | null> {
		const rows = await guarded(() =>
			this.#db
				.select()
				.from(session)
				.leftJoin(userAccount, eq(session.userId, userAccount.id))
				.where(eq(session.tokenHash, hash.toBytes()))
				.limit(1),
		);
		const row = rows[0];
		if (row === undefined) {
			return null;
		}
		// 만료로 거르지 않는다 — 만료 판정은 usecase 몫이다. 사용자 행이 없으면(익명·orphan) user 는 null 이다.
		return {
			session: toSession(row.session),
			user: row.user_account === null ? null : toUser(row.user_account),
		};
	}
}
