// 음성 대조 — 모듈 스키마가 `@pf/db` 인덱스를 임포트하면 drizzle-kit(Node)이 실패해야 한다.
// 인덱스는 `drizzle-orm/bun-sql` 드라이버를 거쳐 `bun` 모듈을 임포트하고, Node 에는 그 모듈이 없다.
import { createDbPool } from "@pf/db";
import { pgSchema, text } from "drizzle-orm/pg-core";

export const probe = pgSchema("probe").table("probe", { id: text("id").notNull() });
export const keep = createDbPool;
