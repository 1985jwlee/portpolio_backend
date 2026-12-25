// raw 질의 결과(열 이름 그대로)를 봉투·회수 값으로 바꾼다. Bun.SQL 은 bigint 를 문자열로 준다.
import type { ClaimedMessage, ReapedMessage } from "../../../port/delivery.ts";

type ClaimedRow = {
	id: string;
	seq: string | number;
	type: string;
	schema_version: number;
	occurred_at: Date | string;
	payload: unknown;
	aggregate_type: string;
	aggregate_id: string;
	aggregate_version: number;
	trace_id: string;
	owner_key: string | null;
	attempts: number;
};

type ReapedRow = {
	id: string;
	type: string;
	trace_id: string;
	owner_key: string | null;
	attempts: number;
	status: string;
	consumer?: string;
};

export function claimedFromRows(
	rows: Iterable<Record<string, unknown>>,
): ClaimedMessage[] {
	// RETURNING 의 순서는 보장되지 않는다.
	// 열 모양은 RETURNING 목록이 정한다 — 드라이버는 그것을 타입으로 알려주지 않는다.
	return Array.from(rows as Iterable<ClaimedRow>, (row) => ({
		attempts: row.attempts,
		envelope: {
			id: row.id,
			seq: Number(row.seq),
			type: row.type,
			version: row.schema_version,
			occurredAt: new Date(row.occurred_at),
			payload: row.payload,
			aggregate: {
				type: row.aggregate_type,
				id: row.aggregate_id,
				version: row.aggregate_version,
			},
			traceId: row.trace_id,
			ownerKey: row.owner_key,
		},
	})).sort((a, b) => a.envelope.seq - b.envelope.seq);
}

export function reapedFromRows(
	rows: Iterable<Record<string, unknown>>,
): ReapedMessage[] {
	return Array.from(rows as Iterable<ReapedRow>, (row) => ({
		id: row.id,
		type: row.type,
		traceId: row.trace_id,
		ownerKey: row.owner_key,
		attempts: row.attempts,
		dead: row.status === "dead",
		...(row.consumer === undefined ? {} : { consumer: row.consumer }),
	}));
}
