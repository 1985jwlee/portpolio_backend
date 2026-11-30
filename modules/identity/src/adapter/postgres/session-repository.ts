// 세션 저장소의 Postgres 어댑터 — 쓰기(SessionRepository)와 인증 조회(SessionLookup)를 한 클래스가 맡는다.
// 스켈레톤(S2-1): 본문은 아직 없다. 쓰기는 각 메서드가 받는 tx.db 로, 조회는 생성자가 받는 읽기 핸들로 한다.
import type { ReadDb, TxContext } from "@pf/db";
import type { Instant } from "@pf/kernel";
import type { RevokeScope, Session } from "../../domain/session";
import type { SessionId } from "../../domain/session-id";
import type { TokenHash } from "../../domain/token-hash";
import type {
	SessionLookup,
	SessionWithUser,
} from "../../port/session-lookup.ts";
import type { SessionRepository } from "../../port/session-repository.ts";

export class PgSessionRepository implements SessionRepository, SessionLookup {
	readonly #db: ReadDb;

	constructor(db: ReadDb) {
		this.#db = db;
	}

	// S2-1 포트(`add`·`touchIfStale`)는 UoW 밖 단문이라 tx 인자가 없다 — 병합 때 S2-1 쪽 시그니처를 따랐다(DV-038 은 tx 가 필요한 S2-3 이후 메서드에 적용).
	async add(_session: Session): Promise<void> {
		throw new Error("not implemented: S2-1 PgSessionRepository.add");
	}

	async touchIfStale(
		_id: SessionId,
		_now: Instant,
		_newExpiry: Instant,
		_intervalMs: number,
	): Promise<boolean> {
		throw new Error("not implemented: S2-1 PgSessionRepository.touchIfStale");
	}

	async expireNow(
		_tx: TxContext,
		_id: SessionId,
		_now: Instant,
	): Promise<boolean> {
		throw new Error("not implemented: S2-3 PgSessionRepository.expireNow");
	}

	async expireWhere(
		_tx: TxContext,
		_scope: RevokeScope,
		_now: Instant,
	): Promise<number> {
		throw new Error("not implemented: S2-6 PgSessionRepository.expireWhere");
	}

	async countActive(
		_tx: TxContext,
		_scope: RevokeScope,
		_now: Instant,
	): Promise<number> {
		throw new Error("not implemented: S2-6 PgSessionRepository.countActive");
	}

	async findByTokenHash(_hash: TokenHash): Promise<Session | null> {
		throw new Error(
			"not implemented: S2-1 PgSessionRepository.findByTokenHash",
		);
	}

	async findWithUserByTokenHash(
		_hash: TokenHash,
	): Promise<SessionWithUser | null> {
		throw new Error(
			"not implemented: S2-1 PgSessionRepository.findWithUserByTokenHash",
		);
	}
}
