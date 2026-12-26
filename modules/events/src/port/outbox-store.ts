import type { TxContext } from "@pf/db";
import type { Uuid } from "@pf/kernel";
import type {
	ClaimedMessage,
	ClaimRequest,
	FailOutcome,
	ReapedMessage,
	ReapRequest,
} from "./delivery.ts";

/** 전부 호출자의 트랜잭션에서 실행한다. 토큰이 다르거나 `processing` 이 아닌 행은 건드리지 않는다. */
export interface OutboxStore {
	/** 선점하고 `seq` 순으로 돌려준다. `attempts` 가 1 오른다. */
	claim(tx: TxContext, request: ClaimRequest): Promise<ClaimedMessage[]>;
	markPublished(tx: TxContext, id: Uuid, token: Uuid): Promise<boolean>;
	fail(
		tx: TxContext,
		id: Uuid,
		token: Uuid,
		outcome: FailOutcome,
	): Promise<boolean>;
	/** 시작하지 않은 행을 `new` 로 돌리고 `attempts` 를 1 줄인다. 돌린 행 수를 돌려준다. */
	release(tx: TxContext, ids: readonly Uuid[], token: Uuid): Promise<number>;
	/** 임대가 만료된(`lease_until < now`) 행을 되돌리거나 `dead` 로 보낸다. `attempts` 는 되돌리지 않는다. */
	reap(tx: TxContext, request: ReapRequest): Promise<ReapedMessage[]>;
}
