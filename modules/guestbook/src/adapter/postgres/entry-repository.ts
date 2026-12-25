// 글 저장의 Postgres 어댑터 — guestbook.entry. 이 모듈 어댑터가 함께 쓰는 `guarded` 도 여기 둔다.
import { classifyDbError, type TxContext } from "@pf/db";
import { type AppError, PermanentError, TransientError } from "@pf/kernel";
import type { Entry } from "../../domain/entry.ts";
import type { EntryRepository } from "../../port/entry-repository.ts";
import { entry as entryTable } from "./schema.ts";

// 드라이버 오류는 바인드 값(본문·이름)을 담을 수 있어 cause 를 싣지 않는다.
function toAppError(error: unknown): AppError {
	const { transient, sqlstate, clientCode } = classifyDbError(error);
	const details = {
		...(sqlstate !== undefined && { sqlstate }),
		...(clientCode !== undefined && { clientCode }),
	};
	if (transient) {
		return new TransientError({
			message: "방명록 저장소에 일시적으로 닿지 못했다",
			details,
		});
	}
	return new PermanentError({
		message: "방명록 저장소 질의가 실패했다",
		details,
	});
}

/** 질의 하나를 실행하고, 드라이버가 던진 것을 값이 실리지 않은 AppError 로 바꿔 던진다. */
export async function guarded<T>(query: () => Promise<T>): Promise<T> {
	try {
		return await query();
	} catch (error) {
		throw toAppError(error);
	}
}

export class PgEntryRepository implements EntryRepository {
	async add(tx: TxContext, entry: Entry): Promise<void> {
		await guarded(() =>
			tx.db.insert(entryTable).values({
				id: entry.id,
				authorSessionId: entry.author.sessionId,
				authorUserId: entry.author.userId,
				displayName: entry.displayName,
				body: entry.body.value,
				status: entry.status,
				version: entry.version,
				createdAt: entry.createdAt,
				updatedAt: entry.updatedAt,
			}),
		);
	}
}
