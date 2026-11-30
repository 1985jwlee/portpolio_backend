import { pgSchema, pgTable, text, uuid } from "drizzle-orm/pg-core";

const alpha = pgSchema("alpha");

// item 만 roles.json 에 있다 — extra(스키마 지정)와 plain(public)은 빠져 위반이다.
export const item = alpha.table("item", {
	id: uuid("id").primaryKey(),
	body: text("body").notNull(),
});

export const extra = alpha.table("extra", {
	id: uuid("id").primaryKey(),
});

export const plain = pgTable("plain", {
	id: uuid("id").primaryKey(),
});
