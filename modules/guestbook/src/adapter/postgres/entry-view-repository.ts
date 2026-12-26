// 목록 읽기 모델의 Postgres 어댑터 — guestbook_read.entry_view. 조회 포트와 갱신 포트를 함께 구현한다.
import type { ReadDb, TxContext } from "@pf/db";
import { and, desc, eq, lt } from "drizzle-orm";
import type {
	EntryViewReader,
	EntryViewRow,
} from "../../port/entry-view-reader.ts";
import type {
	EntryViewWriter,
	PostedEntryView,
} from "../../port/entry-view-writer.ts";
import { guarded } from "./entry-repository.ts";
import { entryView } from "./schema.ts";

export class PgEntryViewRepository implements EntryViewReader, EntryViewWriter {
	readonly #db: ReadDb;

	constructor(db: ReadDb) {
		this.#db = db;
	}

	async page(
		afterId: string | undefined,
		limit: number,
	): Promise<EntryViewRow[]> {
		const rows = await guarded(async () =>
			this.#db
				.select()
				.from(entryView)
				.where(
					and(
						eq(entryView.status, "visible"),
						afterId === undefined ? undefined : lt(entryView.entryId, afterId),
					),
				)
				.orderBy(desc(entryView.entryId))
				.limit(limit),
		);
		return rows.map((row) => ({
			entryId: row.entryId,
			displayName: row.displayName,
			body: row.body,
			version: row.version,
			// CHECK 제약이 두 값만 허용한다.
			authorKind: row.authorKind as EntryViewRow["authorKind"],
			authorActorKey: row.authorActorKey,
			createdAt: row.createdAt,
			updatedAt: row.updatedAt,
		}));
	}

	async addPosted(tx: TxContext, row: PostedEntryView): Promise<boolean> {
		const { seq, ...view } = row;
		// `guarded` 를 쓰지 않는다 — 일시 목록 밖의 오류가 PermanentError 가 되어 첫 실패에 dead 가 된다.
		// 드라이버 예외는 이벤트 러너의 분류가 SQLSTATE 만 남기고 재시도 대상으로 바꾼다(D3).
		const inserted = await tx.db
			.insert(entryView)
			.values({
				...view,
				status: "visible",
				contentSeq: seq,
				statusSeq: seq,
				lastSeq: seq,
			})
			.onConflictDoNothing()
			.returning({ entryId: entryView.entryId });
		return inserted.length === 1;
	}
}
