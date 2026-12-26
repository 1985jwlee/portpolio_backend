// 구독 모듈의 수신 — 전달 트랜잭션 안에서 inbox 에 저장만 한다. 처리는 `RunInbox` 가 한다.
import type { TxContext } from "@pf/db";
import type { EventEnvelope, Receive } from "@pf/kernel";
import type { InboxStore } from "../../port/inbox-store.ts";
import type { TraceRecorder } from "../../port/trace-recorder.ts";

export type ReceiveMessageDeps = {
	readonly consumer: string;
	readonly types: ReadonlySet<string>;
	readonly store: InboxStore;
	readonly trace: TraceRecorder;
};

export class ReceiveMessage {
	readonly #deps: ReceiveMessageDeps;

	constructor(deps: ReceiveMessageDeps) {
		this.#deps = deps;
	}

	/** `EventTransport.subscribe` 에 그대로 넘긴다. 구독하지 않는 종류는 무시한다. */
	readonly receive: Receive<TxContext> = async (
		envelope: EventEnvelope,
		tx: TxContext,
	) => {
		const { consumer, types, store, trace } = this.#deps;
		if (!types.has(envelope.type)) {
			return;
		}
		if (await store.receive(tx, consumer, envelope)) {
			await trace.record(tx, {
				traceId: envelope.traceId,
				ownerKey: envelope.ownerKey,
				step: "received",
				detail: { consumer },
			});
		}
	};
}
