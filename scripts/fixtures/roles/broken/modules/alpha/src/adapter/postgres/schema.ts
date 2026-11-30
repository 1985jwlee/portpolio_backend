import { pgSchema, pgTable, text, uuid } from "drizzle-orm/pg-core";

// 스키마를 지정한 표와 지정하지 않은 표(public) 둘 다 roles.json 에 등재돼 있다.
export const item = pgSchema("alpha").table("item", {
	id: uuid("id").primaryKey(),
	body: text("body").notNull(),
});

export const plain = pgTable("plain", {
	id: uuid("id").primaryKey(),
});
