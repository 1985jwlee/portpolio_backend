import type { TxContext } from "@pf/db";
import type { EventEnvelope, Uuid } from "@pf/kernel";
import type {
	ClaimedMessage,
	ClaimRequest,
	FailOutcome,
	ReapedMessage,
	ReapRequest,
} from "./delivery.ts";

/** 한 모듈의 `inbox_message`. 전부 호출자의 트랜잭션에서 실행하고, 토큰이 다르거나 `processing` 이 아닌 행은 건드리지 않는다. */
export interface InboxStore {
	/** 새 행이면 true, 이미 있으면(재전달) false. */
	receive(
		tx: TxContext,
		consumer: string,
		envelope: EventEnvelope,
	): Promise<boolean>;
	claim(
		tx: TxContext,
		request: ClaimRequest & { readonly consumer: string },
	): Promise<ClaimedMessage[]>;
	complete(
		tx: TxContext,
		consumer: string,
		messageId: Uuid,
		token: Uuid,
	): Promise<boolean>;
	fail(
		tx: TxContext,
		consumer: string,
		messageId: Uuid,
		token: Uuid,
		outcome: FailOutcome,
	): Promise<boolean>;
	/** 시작하지 않은 행을 `received` 로 돌리고 `attempts` 를 1 줄인다. */
	release(
		tx: TxContext,
		consumer: string,
		messageIds: readonly Uuid[],
		token: Uuid,
	): Promise<number>;
	reap(tx: TxContext, request: ReapRequest): Promise<ReapedMessage[]>;
}
