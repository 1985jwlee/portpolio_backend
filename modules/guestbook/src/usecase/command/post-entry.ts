// 글 작성(GB-01). 트랜잭션은 멱등 데코레이터(`Idempotent`)가 열어 넘긴다 — 선점·저장·이벤트·완료가 한 tx 다.
import type { TxContext } from "@pf/db";
import type { OutboxWriter } from "@pf/events-contract";
import {
	type AppError,
	type IdGenerator,
	Result,
	type Uuid,
	ValidationError,
	WriteLockedError,
} from "@pf/kernel";
import { Entry } from "../../domain/entry.ts";
import { EntryBody, hasLoneSurrogate } from "../../domain/entry-body.ts";
import type { EntryPostedEvent } from "../../domain/entry-posted.ts";
import type { EntryRepository } from "../../port/entry-repository.ts";
import type { WriteLockRepository } from "../../port/write-lock-repository.ts";
import { type EntryView, toEntryView } from "../../service/entry-view.ts";
import { captureAppErrorInTx } from "../capture-app-error.ts";

export type GuestbookActor = {
	/** `session:<id>` / `user:<id>`. */
	readonly actorKey: string;
	readonly sessionId: Uuid;
	readonly userId: Uuid | null;
	/** 진입점이 이름 규칙을 검증한 값이다. */
	readonly displayName: string;
};

export type PostEntryInput = {
	readonly body: string;
	readonly traceId: Uuid;
};

export type PostEntryResult = {
	readonly entry: EntryView;
	readonly traceId: Uuid;
};

export type PostEntryDeps = {
	readonly locks: WriteLockRepository;
	readonly entries: EntryRepository;
	readonly outbox: OutboxWriter<TxContext>;
	readonly ids: IdGenerator;
};

export class PostEntry {
	readonly #deps: PostEntryDeps;

	constructor(deps: PostEntryDeps) {
		this.#deps = deps;
	}

	async executeIn(
		tx: TxContext,
		actor: GuestbookActor,
		input: PostEntryInput,
	): Promise<Result<PostEntryResult, AppError>> {
		const { locks, entries, outbox, ids } = this.#deps;
		const lock = await captureAppErrorInTx(() => locks.read(tx));
		if (!lock.ok) {
			return lock;
		}
		if (lock.value.locked) {
			const { reason } = lock.value;
			return Result.err(
				new WriteLockedError({
					message: "쓰기가 잠겨 있다",
					details: reason === null ? {} : { reason },
				}),
			);
		}
		const body = EntryBody.create(input.body);
		if (!body.ok) {
			return body;
		}
		if (hasLoneSurrogate(actor.displayName)) {
			return Result.err(
				new ValidationError({ message: "이름에 짝이 깨진 문자가 있다" }),
			);
		}
		const entry = Entry.post({
			id: ids.next(),
			eventId: ids.next(),
			author: { sessionId: actor.sessionId, userId: actor.userId },
			displayName: actor.displayName,
			body: body.value,
			now: tx.now,
		});
		const saved = await captureAppErrorInTx(async () => {
			await entries.add(tx, entry);
			// Entry 가 기록하는 것은 EntryPostedEvent 뿐이다.
			await outbox.append(
				tx,
				entry.pullEvents() as readonly EntryPostedEvent[],
				{ traceId: input.traceId, ownerKey: actor.actorKey },
			);
		});
		if (!saved.ok) {
			return saved;
		}
		return Result.ok({
			entry: toEntryView({
				id: entry.id,
				displayName: entry.displayName,
				body: entry.body.value,
				authorKind: entry.authorKind(),
				isMine: true,
				version: entry.version,
				createdAt: entry.createdAt,
				updatedAt: entry.updatedAt,
			}),
			traceId: input.traceId,
		});
	}
}
