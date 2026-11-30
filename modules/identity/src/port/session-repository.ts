// 세션 쓰기 포트 — identity.session 을 바꾼다. 모든 메서드가 트랜잭션을 첫 인자로 받는다.
import type { TxContext } from "@pf/db";
import type { Instant } from "@pf/kernel";
import type { RevokeScope, Session, SessionId } from "../domain/session.ts";

export interface SessionRepository {
	insert(tx: TxContext, session: Session): Promise<void>;
	/** 마지막 사용이 intervalMs 이상 지났을 때만 갱신한다. 갱신했으면 true. */
	touchIfStale(
		tx: TxContext,
		id: SessionId,
		now: Instant,
		newExpiry: Instant,
		intervalMs: number,
	): Promise<boolean>;
	expireNow(tx: TxContext, id: SessionId, now: Instant): Promise<boolean>;
	/** 범위의 활성 세션을 만료시키고 개수를 돌려준다. */
	expireWhere(tx: TxContext, scope: RevokeScope, now: Instant): Promise<number>;
	/** --dry-run 용 — 바꾸지 않고 개수만 센다. */
	countActive(tx: TxContext, scope: RevokeScope, now: Instant): Promise<number>;
}
