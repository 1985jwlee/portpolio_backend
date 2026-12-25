// 글 목록 조회 — 읽기 모델만 읽는다.
import { type AppError, type QueryHandler, Result } from "@pf/kernel";
import type { EntryViewReader } from "../../port/entry-view-reader.ts";
import { decodeCursor, encodeCursor } from "../../service/cursor-codec.ts";
import { type EntryPage, toEntryView } from "../../service/entry-view.ts";
import { captureAppError } from "../capture-app-error.ts";

export type ListEntriesInput = {
	readonly limit: number;
	readonly cursor?: string;
};

export class ListEntries
	implements QueryHandler<ListEntriesInput, EntryPage, string | undefined>
{
	readonly #views: EntryViewReader;

	constructor(deps: { readonly views: EntryViewReader }) {
		this.#views = deps.views;
	}

	async execute(
		actorKey: string | undefined,
		input: ListEntriesInput,
	): Promise<Result<EntryPage, AppError>> {
		let afterId: string | undefined;
		if (input.cursor !== undefined) {
			const decoded = decodeCursor(input.cursor);
			if (!decoded.ok) {
				return decoded;
			}
			afterId = decoded.value;
		}
		// 한 건을 더 읽어 다음 페이지가 있는지 본다.
		const rows = await captureAppError(() =>
			this.#views.page(afterId, input.limit + 1),
		);
		if (!rows.ok) {
			return rows;
		}
		const shown = rows.value.slice(0, input.limit);
		const last = shown.at(-1);
		return Result.ok({
			items: shown.map((row) =>
				toEntryView({
					id: row.entryId,
					displayName: row.displayName,
					body: row.body,
					authorKind: row.authorKind,
					isMine: actorKey !== undefined && row.authorActorKey === actorKey,
					version: row.version,
					createdAt: row.createdAt,
					updatedAt: row.updatedAt,
				}),
			),
			nextCursor:
				rows.value.length > input.limit && last !== undefined
					? encodeCursor(last.entryId)
					: null,
		});
	}
}
