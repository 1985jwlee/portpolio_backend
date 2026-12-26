// 쓰기 잠금의 Postgres 어댑터 — guestbook.write_lock. 저장 포트와 조회 포트를 함께 구현한다.
import type { ReadDb, TxContext } from "@pf/db";
import { PermanentError } from "@pf/kernel";
import { eq } from "drizzle-orm";
import type {
	WriteLock,
	WriteLockReader,
} from "../../port/write-lock-reader.ts";
import type { WriteLockRepository } from "../../port/write-lock-repository.ts";
import { guarded } from "./entry-repository.ts";
import { writeLock } from "./schema.ts";

// 행은 하나뿐이다(CHECK id = 1).
const LOCK_ID = 1;

export class PgWriteLockRepository
	implements WriteLockRepository, WriteLockReader
{
	readonly #db: ReadDb;

	constructor(db: ReadDb) {
		this.#db = db;
	}

	/** `tx` 가 있으면 그 트랜잭션에서, 없으면 읽기 핸들로 읽는다. */
	async read(tx?: TxContext): Promise<WriteLock> {
		const db = tx?.db ?? this.#db;
		const rows = await guarded(async () =>
			db
				.select({ locked: writeLock.locked, reason: writeLock.reason })
				.from(writeLock)
				.where(eq(writeLock.id, LOCK_ID)),
		);
		return rows[0] ?? { locked: false, reason: null };
	}

	async set(
		tx: TxContext,
		next: WriteLock,
	): Promise<{ readonly version: number }> {
		const values = {
			locked: next.locked,
			reason: next.reason,
			changedBy: null,
			changedAt: tx.now,
		};
		// 행이 없으면 먼저 만든다 — 없는 행은 잠글 수 없어, 겹친 두 명령이 같은 버전을 계산한다.
		await guarded(() =>
			tx.db
				.insert(writeLock)
				.values({ id: LOCK_ID, ...values, version: 0 })
				.onConflictDoNothing(),
		);
		// 행을 잠그고 버전을 읽는다 — 동시에 도는 명령은 앞 명령이 끝난 뒤의 버전을 본다.
		const current = await guarded(() =>
			tx.db
				.select({ version: writeLock.version })
				.from(writeLock)
				.where(eq(writeLock.id, LOCK_ID))
				.for("update"),
		);
		const rows = await guarded(() =>
			tx.db
				.update(writeLock)
				.set({ ...values, version: (current[0]?.version ?? 0) + 1 })
				.where(eq(writeLock.id, LOCK_ID))
				.returning({ version: writeLock.version }),
		);
		const row = rows[0];
		if (row === undefined) {
			throw new PermanentError({ message: "쓰기 잠금 행이 반환되지 않았다" });
		}
		return row;
	}
}
