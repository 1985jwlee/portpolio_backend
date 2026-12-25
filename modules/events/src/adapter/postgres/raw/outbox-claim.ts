// raw SQL 레지스트리(ADR-025) — outbox 선점·회수(F13 §3.2). `FOR UPDATE SKIP LOCKED` CTE 는 빌더로 쓰지 않는다.
// 시각은 DB 의 now() 가 아니라 tx.now 를 바인드한다(D2).
import type { TxContext } from "@pf/db";
import { sql } from "drizzle-orm";
import type {
	ClaimedMessage,
	ClaimRequest,
	ReapedMessage,
	ReapRequest,
} from "../../../port/delivery.ts";
import { outboxEvent } from "../schema.ts";
import { claimedFromRows, reapedFromRows } from "./rows.ts";

export async function claimOutbox(
	tx: TxContext,
	request: ClaimRequest,
): Promise<ClaimedMessage[]> {
	const leaseUntil = new Date(tx.now.getTime() + request.leaseSeconds * 1000);
	// 같은 집합체의 앞선 미발행 이벤트가 있으면 뒤 이벤트는 가져가지 않는다.
	const rows = await tx.db.execute(sql`
		WITH picked AS (
			SELECT o.id FROM ${outboxEvent} o
			WHERE o.status = 'new'
				AND o.next_attempt_at <= ${tx.now}
				AND NOT EXISTS (
					SELECT 1 FROM ${outboxEvent} p
					WHERE p.aggregate_id = o.aggregate_id
						AND p.seq < o.seq
						AND p.status IN ('new', 'processing'))
			ORDER BY o.seq
			LIMIT ${request.limit}
			FOR UPDATE SKIP LOCKED
		)
		UPDATE ${outboxEvent} o
		SET status = 'processing', claim_token = ${request.token}, claimed_by = ${request.owner},
			lease_until = ${leaseUntil}, attempts = o.attempts + 1
		FROM picked
		WHERE o.id = picked.id
		RETURNING o.id, o.seq, o.type, o.schema_version, o.occurred_at, o.payload,
			o.aggregate_type, o.aggregate_id, o.aggregate_version, o.trace_id, o.owner_key, o.attempts`);
	return claimedFromRows(rows);
}

export async function reapOutbox(
	tx: TxContext,
	request: ReapRequest,
): Promise<ReapedMessage[]> {
	const rows = await tx.db.execute(sql`
		WITH expired AS (
			SELECT id FROM ${outboxEvent}
			WHERE status = 'processing' AND lease_until < ${tx.now}
			ORDER BY lease_until
			LIMIT ${request.limit}
			FOR UPDATE SKIP LOCKED
		)
		UPDATE ${outboxEvent} o
		SET status = CASE WHEN o.attempts >= ${request.maxAttempts} THEN 'dead' ELSE 'new' END,
			next_attempt_at = ${tx.now}, claim_token = NULL, claimed_by = NULL, lease_until = NULL,
			last_error = 'lease_expired'
		FROM expired
		WHERE o.id = expired.id
		RETURNING o.id, o.type, o.trace_id, o.owner_key, o.attempts, o.status`);
	return reapedFromRows(rows);
}
