// outbox 의 선점·발행완료·실패·반납·회수. 선점과 회수의 SQL 은 raw/ 에 있다.
import type { TxContext } from "@pf/db";
import type { Uuid } from "@pf/kernel";
import { and, eq, inArray } from "drizzle-orm";
import type {
	ClaimedMessage,
	ClaimRequest,
	FailOutcome,
	ReapedMessage,
	ReapRequest,
} from "../../port/delivery.ts";
import type { OutboxStore } from "../../port/outbox-store.ts";
import { oneLess } from "./raw/inbox-claim.ts";
import { claimOutbox, reapOutbox } from "./raw/outbox-claim.ts";
import { outboxEvent } from "./schema.ts";

const CLEARED = { claimToken: null, claimedBy: null, leaseUntil: null };

const heldBy = (token: Uuid) =>
	and(eq(outboxEvent.claimToken, token), eq(outboxEvent.status, "processing"));

export class PostgresOutboxStore implements OutboxStore {
	claim(tx: TxContext, request: ClaimRequest): Promise<ClaimedMessage[]> {
		return claimOutbox(tx, request);
	}

	async markPublished(tx: TxContext, id: Uuid, token: Uuid): Promise<boolean> {
		const rows = await tx.db
			.update(outboxEvent)
			.set({ ...CLEARED, status: "published", publishedAt: tx.now })
			.where(and(eq(outboxEvent.id, id), heldBy(token)))
			.returning({ id: outboxEvent.id });
		return rows.length === 1;
	}

	async fail(
		tx: TxContext,
		id: Uuid,
		token: Uuid,
		outcome: FailOutcome,
	): Promise<boolean> {
		const rows = await tx.db
			.update(outboxEvent)
			.set({
				...CLEARED,
				lastError: outcome.lastError.slice(0, 500),
				...(outcome.kind === "dead"
					? { status: "dead" }
					: { status: "new", nextAttemptAt: outcome.nextAt }),
			})
			.where(and(eq(outboxEvent.id, id), heldBy(token)))
			.returning({ id: outboxEvent.id });
		return rows.length === 1;
	}

	async release(
		tx: TxContext,
		ids: readonly Uuid[],
		token: Uuid,
	): Promise<number> {
		if (ids.length === 0) {
			return 0;
		}
		const rows = await tx.db
			.update(outboxEvent)
			.set({
				...CLEARED,
				status: "new",
				attempts: oneLess(outboxEvent.attempts),
			})
			.where(and(inArray(outboxEvent.id, [...ids]), heldBy(token)))
			.returning({ id: outboxEvent.id });
		return rows.length;
	}

	reap(tx: TxContext, request: ReapRequest): Promise<ReapedMessage[]> {
		return reapOutbox(tx, request);
	}
}
