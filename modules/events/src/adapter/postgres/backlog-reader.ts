// 밀림과 dead 를 읽는다(D14) — worker 헬스가 쓴다. 질의의 시간 한도는 호출 쪽이 건다.
import type { ReadDb } from "@pf/db";
import { inboxColumns } from "@pf/db/columns";
import { eq, inArray, min } from "drizzle-orm";
import { pgSchema } from "drizzle-orm/pg-core";
import { outboxEvent } from "./schema.ts";

export class PostgresBacklogReader {
	readonly #db: ReadDb;
	readonly #inboxes: ReturnType<typeof inboxTable>[];

	constructor(db: ReadDb, inboxSchemas: readonly string[]) {
		this.#db = db;
		this.#inboxes = inboxSchemas.map(inboxTable);
	}

	/** 아직 끝나지 않은 outbox·inbox 행 중 가장 오래된 것의 나이(초). 없으면 null. */
	async oldestPendingSeconds(now: Date): Promise<number | null> {
		const rows = await Promise.all([
			// outbox 의 부분 인덱스는 상태 하나씩이라 묶어 물으면 표 전체를 훑는다.
			...(["new", "processing"] as const).map((status) =>
				this.#db
					.select({ at: min(outboxEvent.createdAt) })
					.from(outboxEvent)
					.where(eq(outboxEvent.status, status)),
			),
			...this.#inboxes.map((inbox) =>
				this.#db
					.select({ at: min(inbox.receivedAt) })
					.from(inbox)
					.where(inArray(inbox.status, ["received", "processing"])),
			),
		]);
		const times = rows.flatMap(([row]) =>
			row?.at ? [new Date(row.at).getTime()] : [],
		);
		return times.length === 0
			? null
			: (now.getTime() - Math.min(...times)) / 1000;
	}

	async deadCount(): Promise<number> {
		const counts = await Promise.all([
			this.#db.$count(outboxEvent, eq(outboxEvent.status, "dead")),
			...this.#inboxes.map((inbox) =>
				this.#db.$count(inbox, eq(inbox.status, "dead")),
			),
		]);
		return counts.reduce((sum, count) => sum + count, 0);
	}
}

const inboxTable = (schemaName: string) =>
	pgSchema(schemaName).table("inbox_message", inboxColumns());
