// raw SQL 레지스트리(ADR-025) — inbox 선점·회수·시도 횟수 되돌림(F13 §3.2). 표는 모듈 스키마마다 같은 모양이라 인자로 받는다.
import type { TxContext } from "@pf/db";
import { type SQL, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type {
	ClaimedMessage,
	ClaimRequest,
	ReapedMessage,
	ReapRequest,
} from "../../../port/delivery.ts";
import { claimedFromRows, reapedFromRows } from "./rows.ts";

/** 반납할 때의 `attempts - 1`. outbox·inbox 가 함께 쓴다. */
export function oneLess(column: unknown): SQL {
	return sql`${column} - 1`;
}

export async function claimInbox(
	tx: TxContext,
	table: PgTable,
	request: ClaimRequest & { readonly consumer: string },
): Promise<ClaimedMessage[]> {
	const leaseUntil = new Date(tx.now.getTime() + request.leaseSeconds * 1000);
	const rows = await tx.db.execute(sql`
		WITH picked AS (
			SELECT c.consumer, c.message_id FROM ${table} c
			WHERE c.consumer = ${request.consumer}
				AND c.status = 'received'
				AND c.next_attempt_at <= ${tx.now}
				AND NOT EXISTS (
					SELECT 1 FROM ${table} p
					WHERE p.consumer = c.consumer
						AND p.aggregate_id = c.aggregate_id
						AND p.seq < c.seq
						AND p.status IN ('received', 'processing'))
			ORDER BY c.seq
			LIMIT ${request.limit}
			FOR UPDATE SKIP LOCKED
		)
		UPDATE ${table} i
		SET status = 'processing', claim_token = ${request.token}, claimed_by = ${request.owner},
			lease_until = ${leaseUntil}, attempts = i.attempts + 1
		FROM picked
		WHERE i.consumer = picked.consumer AND i.message_id = picked.message_id
		RETURNING i.message_id AS id, i.seq, i.type, i.schema_version, i.occurred_at, i.payload,
			i.aggregate_type, i.aggregate_id, i.aggregate_version, i.trace_id, i.owner_key, i.attempts`);
	return claimedFromRows(rows);
}

export async function reapInbox(
	tx: TxContext,
	table: PgTable,
	request: ReapRequest,
): Promise<ReapedMessage[]> {
	const rows = await tx.db.execute(sql`
		WITH expired AS (
			SELECT consumer, message_id FROM ${table}
			WHERE status = 'processing' AND lease_until < ${tx.now}
			ORDER BY lease_until
			LIMIT ${request.limit}
			FOR UPDATE SKIP LOCKED
		)
		UPDATE ${table} i
		SET status = CASE WHEN i.attempts >= ${request.maxAttempts} THEN 'dead' ELSE 'received' END,
			next_attempt_at = ${tx.now}, claim_token = NULL, claimed_by = NULL, lease_until = NULL,
			last_error = 'lease_expired'
		FROM expired
		WHERE i.consumer = expired.consumer AND i.message_id = expired.message_id
		RETURNING i.message_id AS id, i.type, i.consumer, i.trace_id, i.owner_key, i.attempts, i.status`);
	return reapedFromRows(rows);
}
