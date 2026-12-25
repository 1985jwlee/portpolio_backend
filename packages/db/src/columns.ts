// 모듈 스키마가 함께 쓰는 Drizzle 열 형식.
import {
	bigint,
	customType,
	integer,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";

/**
 * 객체를 그대로 드라이버에 넘기는 jsonb 열. drizzle 0.45.4 의 내장 `jsonb` 는 값을 `JSON.stringify` 한 문자열로 넘기고
 * Bun.SQL 이 jsonb 매개변수를 다시 직렬화해, 행에 객체가 아니라 JSON 문자열 스칼라가 들어간다(DV-034).
 * 직렬화를 드라이버 한 곳에서만 하도록 모든 모듈의 jsonb 열은 이것을 쓴다.
 */
export const jsonbObject = customType<{
	data: Record<string, unknown>;
	driverData: Record<string, unknown>;
}>({
	dataType: () => "jsonb",
	toDriver: (value) => value,
	fromDriver: (value) => value,
});

/**
 * 모든 모듈의 `inbox_message` 공통 열(database-schema §4-5). 표는 각 모듈이 `<스키마>.table("inbox_message", …)` 로 만들고
 * 기본키 (consumer, message_id)도 거기서 건다. 열 빌더는 표마다 새로 만들어야 해서 함수다.
 */
export function inboxColumns() {
	const at = (name: string) => timestamp(name, { withTimezone: true });
	return {
		consumer: text("consumer").notNull(),
		messageId: uuid("message_id").notNull(),
		source: text("source").notNull(),
		type: text("type").notNull(),
		schemaVersion: integer("schema_version").notNull(),
		occurredAt: at("occurred_at").notNull(),
		seq: bigint("seq", { mode: "number" }).notNull(),
		aggregateType: text("aggregate_type").notNull(),
		aggregateId: uuid("aggregate_id").notNull(),
		aggregateVersion: integer("aggregate_version").notNull(),
		traceId: uuid("trace_id").notNull(),
		ownerKey: text("owner_key"),
		payload: jsonbObject("payload").notNull(),
		status: text("status").notNull(),
		claimToken: uuid("claim_token"),
		claimedBy: text("claimed_by"),
		leaseUntil: at("lease_until"),
		attempts: integer("attempts").notNull().default(0),
		nextAttemptAt: at("next_attempt_at").notNull(),
		lastError: text("last_error"),
		receivedAt: at("received_at").notNull(),
		processedAt: at("processed_at"),
	};
}
