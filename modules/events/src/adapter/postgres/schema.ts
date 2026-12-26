// events 스키마의 Drizzle 표 — 마이그레이션 SQL(migrations/*.sql)과 열 이름·타입이 같아야 한다.
// CHECK(category·reason_code 길이·detail 크기)와 인덱스는 SQL 이 정본이고 여기에는 옮기지 않는다 — 시험이 쓰는 모양만 둔다.
import { jsonbObject } from "@pf/db/columns";
import {
	bigint,
	integer,
	pgSchema,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";

const events = pgSchema("events");

/** 감사 로그 — 추가 전용(보안·운영 감사, ADR-027). 행위와 같은 트랜잭션에서 쓴다. */
export const auditLog = events.table("audit_log", {
	id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
	at: timestamp("at", { withTimezone: true }).notNull(),
	category: text("category").notNull(),
	action: text("action").notNull(),
	actorRole: text("actor_role").notNull(),
	actorKey: text("actor_key"),
	targetType: text("target_type"),
	targetId: text("target_id"),
	outcome: text("outcome").notNull(),
	reasonCode: text("reason_code"),
	traceId: uuid("trace_id").notNull(),
	detail: jsonbObject("detail").notNull(),
});

const at = (name: string) => timestamp(name, { withTimezone: true });

/** 발행 대기 이벤트 — 명령과 같은 트랜잭션에서 쓰고 디스패처가 선점해 전달한다. */
export const outboxEvent = events.table("outbox_event", {
	id: uuid("id").primaryKey(),
	seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
	type: text("type").notNull(),
	schemaVersion: integer("schema_version").notNull(),
	occurredAt: at("occurred_at").notNull(),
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
	createdAt: at("created_at").notNull(),
	publishedAt: at("published_at"),
});

/** 흐름 단계 기록 — 추가만 한다. */
export const traceStep = events.table("trace_step", {
	id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
	traceId: uuid("trace_id").notNull(),
	step: text("step").notNull(),
	at: at("at").notNull(),
	detail: jsonbObject("detail").notNull(),
	ownerKey: text("owner_key"),
});
