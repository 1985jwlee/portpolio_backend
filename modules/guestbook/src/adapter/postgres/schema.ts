// guestbook·guestbook_read 스키마의 Drizzle 표 — 마이그레이션 SQL(migrations/*.sql)과 열 이름·타입·NOT NULL 이 같아야 한다.
// UNIQUE·CHECK·인덱스는 SQL 이 정본이고 여기에는 옮기지 않는다. 열과 기본키까지만 둔다.
import { inboxColumns, jsonbObject } from "@pf/db/columns";
import {
	bigint,
	boolean,
	integer,
	pgSchema,
	primaryKey,
	smallint,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";

const guestbook = pgSchema("guestbook");
const guestbookRead = pgSchema("guestbook_read");

const at = (name: string) => timestamp(name, { withTimezone: true });

/** 방명록 글(쓰기 모델). */
export const entry = guestbook.table("entry", {
	id: uuid("id").primaryKey(),
	authorSessionId: uuid("author_session_id"),
	authorUserId: uuid("author_user_id"),
	displayName: text("display_name").notNull(),
	body: text("body").notNull(),
	status: text("status").notNull(),
	version: integer("version").notNull(),
	createdAt: at("created_at").notNull(),
	updatedAt: at("updated_at").notNull(),
});

/** 멱등 키 — (행위자 키, 키) 가 기본키다. */
export const requestKey = guestbook.table(
	"request_key",
	{
		actorKey: text("actor_key").notNull(),
		key: uuid("key").notNull(),
		requestHash: text("request_hash").notNull(),
		status: text("status").notNull(),
		responseStatus: integer("response_status"),
		responseBody: jsonbObject("response_body"),
		createdAt: at("created_at").notNull(),
	},
	(table) => [primaryKey({ columns: [table.actorKey, table.key] })],
);

/** 쓰기 잠금 — 행은 하나(id = 1)이고, 없으면 열림이다. */
export const writeLock = guestbook.table("write_lock", {
	id: smallint("id").primaryKey(),
	locked: boolean("locked").notNull(),
	reason: text("reason"),
	changedBy: uuid("changed_by"),
	changedAt: at("changed_at").notNull(),
	version: integer("version").notNull(),
});

export const inboxMessage = guestbook.table(
	"inbox_message",
	inboxColumns(),
	(table) => [primaryKey({ columns: [table.consumer, table.messageId] })],
);

/** 목록 조회용 읽기 모델 — 프로젝터만 쓴다. */
export const entryView = guestbookRead.table("entry_view", {
	entryId: uuid("entry_id").primaryKey(),
	displayName: text("display_name").notNull(),
	body: text("body").notNull(),
	status: text("status").notNull(),
	version: integer("version").notNull(),
	authorKind: text("author_kind").notNull(),
	authorActorKey: text("author_actor_key"),
	createdAt: at("created_at").notNull(),
	updatedAt: at("updated_at").notNull(),
	contentSeq: bigint("content_seq", { mode: "number" }).notNull(),
	statusSeq: bigint("status_seq", { mode: "number" }).notNull(),
	lastSeq: bigint("last_seq", { mode: "number" }).notNull(),
});
