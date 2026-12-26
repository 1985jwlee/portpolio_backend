// 한 모듈의 inbox — 수신·선점·완료·실패·반납·회수. 표를 만드는 것은 그 모듈의 마이그레이션이고 여기는 같은 모양을 스키마 이름으로 가리킨다.
import type { TxContext } from "@pf/db";
import { inboxColumns } from "@pf/db/columns";
import { type EventEnvelope, PermanentError, type Uuid } from "@pf/kernel";
import { and, eq, inArray } from "drizzle-orm";
import { pgSchema } from "drizzle-orm/pg-core";
import type {
	ClaimedMessage,
	ClaimRequest,
	FailOutcome,
	ReapedMessage,
	ReapRequest,
} from "../../port/delivery.ts";
import type { InboxStore } from "../../port/inbox-store.ts";
import { claimInbox, oneLess, reapInbox } from "./raw/inbox-claim.ts";

const CLEARED = { claimToken: null, claimedBy: null, leaseUntil: null };
// 지금 inbox 로 들어오는 발신은 outbox 하나다(F13 EV-03).
const SOURCE = "events";

const inboxTable = (schemaName: string) =>
	pgSchema(schemaName).table("inbox_message", inboxColumns());

function objectPayload(value: unknown): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new PermanentError({ message: "이벤트 payload 가 객체가 아니다" });
	}
	return { ...value };
}

export class PostgresInboxStore implements InboxStore {
	readonly #table: ReturnType<typeof inboxTable>;

	constructor(schemaName: string) {
		this.#table = inboxTable(schemaName);
	}

	async receive(
		tx: TxContext,
		consumer: string,
		envelope: EventEnvelope,
	): Promise<boolean> {
		const rows = await tx.db
			.insert(this.#table)
			.values({
				consumer,
				messageId: envelope.id,
				source: SOURCE,
				type: envelope.type,
				schemaVersion: envelope.version,
				occurredAt: envelope.occurredAt,
				seq: envelope.seq,
				aggregateType: envelope.aggregate.type,
				aggregateId: envelope.aggregate.id,
				aggregateVersion: envelope.aggregate.version,
				traceId: envelope.traceId,
				ownerKey: envelope.ownerKey,
				payload: objectPayload(envelope.payload),
				status: "received",
				nextAttemptAt: tx.now,
				receivedAt: tx.now,
			})
			.onConflictDoNothing()
			.returning({ messageId: this.#table.messageId });
		return rows.length === 1;
	}

	claim(
		tx: TxContext,
		request: ClaimRequest & { readonly consumer: string },
	): Promise<ClaimedMessage[]> {
		return claimInbox(tx, this.#table, request);
	}

	async complete(
		tx: TxContext,
		consumer: string,
		messageId: Uuid,
		token: Uuid,
	): Promise<boolean> {
		const table = this.#table;
		const rows = await tx.db
			.update(table)
			.set({ ...CLEARED, status: "processed", processedAt: tx.now })
			.where(and(eq(table.messageId, messageId), this.#heldBy(consumer, token)))
			.returning({ messageId: table.messageId });
		return rows.length === 1;
	}

	async fail(
		tx: TxContext,
		consumer: string,
		messageId: Uuid,
		token: Uuid,
		outcome: FailOutcome,
	): Promise<boolean> {
		const table = this.#table;
		const rows = await tx.db
			.update(table)
			.set({
				...CLEARED,
				lastError: outcome.lastError.slice(0, 500),
				...(outcome.kind === "dead"
					? { status: "dead" }
					: { status: "received", nextAttemptAt: outcome.nextAt }),
			})
			.where(and(eq(table.messageId, messageId), this.#heldBy(consumer, token)))
			.returning({ messageId: table.messageId });
		return rows.length === 1;
	}

	async release(
		tx: TxContext,
		consumer: string,
		messageIds: readonly Uuid[],
		token: Uuid,
	): Promise<number> {
		if (messageIds.length === 0) {
			return 0;
		}
		const table = this.#table;
		const rows = await tx.db
			.update(table)
			.set({
				...CLEARED,
				status: "received",
				attempts: oneLess(table.attempts),
			})
			.where(
				and(
					inArray(table.messageId, [...messageIds]),
					this.#heldBy(consumer, token),
				),
			)
			.returning({ messageId: table.messageId });
		return rows.length;
	}

	reap(tx: TxContext, request: ReapRequest): Promise<ReapedMessage[]> {
		return reapInbox(tx, this.#table, request);
	}

	#heldBy(consumer: string, token: Uuid) {
		const table = this.#table;
		return and(
			eq(table.consumer, consumer),
			eq(table.claimToken, token),
			eq(table.status, "processing"),
		);
	}
}
