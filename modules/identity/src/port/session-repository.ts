import type { TxContext } from "@pf/db";
import type { Instant } from "@pf/kernel";
import type { RevokeScope, Session } from "../domain/session";
import type { SessionId } from "../domain/session-id";

/**
 * 세션 쓰기 포트. 오류는 `AppError` 를 던진다(kernel 포트 관례).
 * 쓰기는 전부 호출자가 연 트랜잭션(`tx`) 안에서만 실행된다 — usecase 가 `uow.run` 으로 tx 를 열고 넘긴다.
 * 메서드 이름이 `insert` 가 아니라 `add` 인 것은 의도다 — B11-write 가 어댑터 밖의 `.insert(` 호출을 위반으로 잡는다.
 */
export interface SessionRepository {
	/**
	 * 새 세션을 호출자의 tx 안에서 저장한다. `token_hash` 또는 id 가 이미 있으면 `ConflictError`, 일시 장애면 `TransientError` 를 던진다.
	 */
	add(tx: TxContext, session: Session): Promise<void>;

	/**
	 * `last_seen_at <= now - intervalMs` 이고 `expires_at > now` 인 세션만 마지막 사용을 `now` 로, 만료를 `newExpiresAt` 로 갱신한다(호출자의 tx 안).
	 * 갱신했으면 true, 조건에 안 맞거나 세션이 없으면 false 다(오류가 아니다).
	 */
	touchIfStale(
		tx: TxContext,
		id: SessionId,
		now: Instant,
		newExpiresAt: Instant,
		intervalMs: number,
	): Promise<boolean>;

	/**
	 * 살아 있는 세션(`expires_at > now`)만 즉시 만료시킨다 — `expires_at` 과 `last_seen_at` 을 `now` 로 쓴다(호출자의 tx 안).
	 * `last_seen_at` 도 쓰는 것은 같은 세션의 늦은 `touchIfStale` 이 만료된 세션을 되살리지 못하게 막기 위해서다.
	 * 행은 지우지 않는다. 만료시켰으면 true, 없거나 이미 만료면 false 다(오류가 아니다).
	 */
	expireNow(tx: TxContext, id: SessionId, now: Instant): Promise<boolean>;

	/**
	 * 범위 안의 살아 있는 세션(`expires_at > now`)을 전부 만료시키고 그 건수를 돌려준다(호출자의 tx 안).
	 * 쓰는 값은 `expireNow` 와 같다 — `expires_at` 과 `last_seen_at` 을 `now` 로. 행은 지우지 않는다.
	 */
	expireWhere(tx: TxContext, scope: RevokeScope, now: Instant): Promise<number>;

	/** `expireWhere` 가 같은 `now` 에 만료시킬 건수 — 아무것도 바꾸지 않는다. */
	countActive(tx: TxContext, scope: RevokeScope, now: Instant): Promise<number>;
}
