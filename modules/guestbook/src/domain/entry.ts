// 방명록 글 애그리거트 — 작성 시 `entry.posted` 를 기록한다.
import { AggregateRoot, type Instant, type Uuid } from "@pf/kernel";
import type { EntryBody } from "./entry-body.ts";
import {
	type AuthorKind,
	ENTRY_POSTED_TYPE,
	ENTRY_POSTED_VERSION,
	type EntryPostedEvent,
} from "./entry-posted.ts";

export type EntryStatus = "visible" | "hidden" | "deleted";

export type EntryAuthor = {
	readonly sessionId: Uuid;
	readonly userId: Uuid | null;
};

type EntryProps = {
	readonly id: Uuid;
	readonly author: EntryAuthor;
	readonly displayName: string;
	readonly body: EntryBody;
	readonly now: Instant;
};

export class Entry extends AggregateRoot<Uuid> {
	readonly author: EntryAuthor;
	readonly displayName: string;
	readonly body: EntryBody;
	readonly status: EntryStatus = "visible";
	readonly createdAt: Instant;
	readonly updatedAt: Instant;

	private constructor(props: EntryProps) {
		super(props.id, 1);
		this.author = props.author;
		this.displayName = props.displayName;
		this.body = props.body;
		this.createdAt = props.now;
		this.updatedAt = props.now;
	}

	static post(props: EntryProps & { readonly eventId: Uuid }): Entry {
		const entry = new Entry(props);
		const { userId } = entry.author;
		const event: EntryPostedEvent = {
			eventId: props.eventId,
			type: ENTRY_POSTED_TYPE,
			schemaVersion: ENTRY_POSTED_VERSION,
			occurredAt: props.now,
			aggregateId: entry.id,
			aggregateVersion: entry.version,
			aggregateType: "entry",
			payload: {
				entryId: entry.id,
				displayName: entry.displayName,
				body: entry.body.value,
				authorKind: entry.authorKind(),
				createdAt: props.now.toISOString(),
				...(userId !== null && { authorUserId: userId }),
			},
		};
		entry.record(event);
		return entry;
	}

	authorKind(): AuthorKind {
		return this.author.userId === null ? "anonymous" : "user";
	}
}
