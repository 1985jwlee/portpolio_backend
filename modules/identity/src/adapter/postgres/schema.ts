// identity 스키마의 Drizzle 표 — 마이그레이션 SQL(migrations/*.sql 을 순서대로 적용한 결과)과 열 이름·타입·NOT NULL 이 같아야 한다.
// UNIQUE·FOREIGN KEY·CHECK·인덱스는 SQL 이 정본이고 여기에는 옮기지 않는다 — 열과 기본키까지만 둔다.
// DEFAULT 는 두지 않는다 — 식별자는 앱이 만들고 시각은 tx.now 로 넘긴다.
import { jsonbObject } from "@pf/db/columns";
import {
	bigint,
	customType,
	integer,
	pgSchema,
	primaryKey,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";

// drizzle-orm 0.45.4 의 pg-core 에는 bytea 내장 빌더가 없어 바이트 배열을 그대로 넘기는 열 형식을 둔다.
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
	dataType: () => "bytea",
	toDriver: (value) => value,
	fromDriver: (value) => value,
});

const identity = pgSchema("identity");

/** GitHub 로그인으로 만들어진 계정. */
export const userAccount = identity.table("user_account", {
	id: uuid("id").primaryKey(),
	githubId: bigint("github_id", { mode: "bigint" }).notNull(),
	login: text("login").notNull(),
	displayName: text("display_name").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
	lastLoginAt: timestamp("last_login_at", { withTimezone: true }).notNull(),
});

/** 세션 — 토큰 원문은 저장하지 않고 해시만 둔다. userId 가 null 이면 익명. */
export const session = identity.table("session", {
	id: uuid("id").primaryKey(),
	tokenHash: bytea("token_hash").notNull(),
	userId: uuid("user_id"),
	createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
	lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/** 멱등 키 — (행위자 키, 키) 가 기본키다. */
export const requestKey = identity.table(
	"request_key",
	{
		actorKey: text("actor_key").notNull(),
		key: uuid("key").notNull(),
		requestHash: text("request_hash").notNull(),
		status: text("status").notNull(),
		responseStatus: integer("response_status"),
		responseBody: jsonbObject("response_body"),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
	},
	(table) => [primaryKey({ columns: [table.actorKey, table.key] })],
);
