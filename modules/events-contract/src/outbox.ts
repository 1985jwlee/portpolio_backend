// 명령 모듈이 자기 트랜잭션 안에서 이벤트를 outbox 에 남기는 계약 — 구현은 events 모듈의 어댑터다.
import type { DomainEvent, Uuid } from "@pf/kernel";

export type OutboxEvent = DomainEvent & {
	readonly aggregateType: string;
	readonly payload: Readonly<Record<string, unknown>>;
};

export type AppendContext = {
	readonly traceId: Uuid;
	readonly ownerKey: string | null;
};

export interface OutboxWriter<Tx> {
	/** 호출자의 트랜잭션에 이벤트를 입력 순서대로 남긴다. 실패는 던진다. */
	append(
		tx: Tx,
		events: readonly OutboxEvent[],
		ctx: AppendContext,
	): Promise<void>;
}
