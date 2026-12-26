// `entry.posted` 를 목록 읽기 모델에 반영한다. 재전달은 이미 있는 행을 바꾸지 않는다(숨긴 글이 되살아나지 않는다).
import type { TxContext } from "@pf/db";
import {
	type AppError,
	type EventEnvelope,
	type EventHandler,
	PermanentError,
	Result,
} from "@pf/kernel";
import {
	ENTRY_POSTED_TYPE,
	ENTRY_POSTED_VERSION,
	parseEntryPosted,
} from "../../domain/entry-posted.ts";
import type { EntryViewWriter } from "../../port/entry-view-writer.ts";
import { captureAppError } from "../capture-app-error.ts";

export class GuestbookProjector
	implements EventHandler<EventEnvelope, TxContext>
{
	readonly consumer = "guestbook-projector";
	readonly types: ReadonlySet<string> = new Set([ENTRY_POSTED_TYPE]);
	readonly #views: EntryViewWriter;

	constructor(deps: { readonly views: EntryViewWriter }) {
		this.#views = deps.views;
	}

	async execute(
		tx: TxContext,
		envelope: EventEnvelope,
	): Promise<Result<void, AppError>> {
		// 모르는 버전은 다시 해도 같으므로 재시도하지 않는 오류다.
		if (envelope.version > ENTRY_POSTED_VERSION) {
			return Result.err(
				new PermanentError({
					message: "모르는 entry.posted 스키마 버전이다",
				}),
			);
		}
		const posted = parseEntryPosted(envelope.payload);
		if (!posted.ok) {
			return posted;
		}
		const { entryId, displayName, body, authorKind, createdAt } = posted.value;
		const at = new Date(createdAt);
		const added = await captureAppError(() =>
			this.#views.addPosted(tx, {
				entryId,
				displayName,
				body,
				version: envelope.aggregate.version,
				authorKind,
				authorActorKey: envelope.ownerKey,
				createdAt: at,
				updatedAt: at,
				seq: envelope.seq,
			}),
		);
		return added.ok ? Result.ok(undefined) : added;
	}
}
