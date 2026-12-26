// 명령의 트랜잭션에 이벤트를 남긴다 — 도메인 변경과 함께 커밋·롤백된다.
import type { TxContext } from "@pf/db";
import type {
	AppendContext,
	OutboxEvent,
	OutboxWriter,
} from "@pf/events-contract";
import { type Faults, PermanentError } from "@pf/kernel";
import type { TraceRecorder } from "../../port/trace-recorder.ts";
import { outboxEvent } from "./schema.ts";

/** 장애 주입 지점 — testkit 의 `FAULT_POINTS` 와 같은 문자열이다(시험이 본다). */
export const OUTBOX_WRITER_BEFORE_APPEND = "events.outbox_writer.before_append";
export const OUTBOX_WRITER_AFTER_APPEND = "events.outbox_writer.after_append";

export class PostgresOutboxWriter implements OutboxWriter<TxContext> {
	readonly #faults: Faults;
	readonly #trace: TraceRecorder;

	constructor(faults: Faults, trace: TraceRecorder) {
		this.#faults = faults;
		this.#trace = trace;
	}

	async append(
		tx: TxContext,
		events: readonly OutboxEvent[],
		ctx: AppendContext,
	): Promise<void> {
		const { traceId, ownerKey } = ctx;
		for (const event of events) {
			await this.#faults.hit(OUTBOX_WRITER_BEFORE_APPEND);
			await this.#trace.record(tx, {
				traceId,
				ownerKey,
				step: "written",
				detail: { aggregate: event.aggregateType },
			});
			const [row] = await tx.db
				.insert(outboxEvent)
				.values({
					id: event.eventId,
					type: event.type,
					schemaVersion: event.schemaVersion,
					occurredAt: event.occurredAt,
					aggregateType: event.aggregateType,
					aggregateId: event.aggregateId,
					aggregateVersion: event.aggregateVersion,
					traceId,
					ownerKey,
					payload: { ...event.payload },
					status: "new",
					nextAttemptAt: tx.now,
					createdAt: tx.now,
				})
				.returning({ seq: outboxEvent.seq });
			if (row?.seq === undefined || row.seq === null) {
				throw new PermanentError({ message: "outbox 순번을 받지 못했다" });
			}
			await this.#trace.record(tx, {
				traceId,
				ownerKey,
				step: "outboxed",
				detail: { type: event.type, seq: row.seq },
			});
			await this.#faults.hit(OUTBOX_WRITER_AFTER_APPEND);
		}
	}
}
