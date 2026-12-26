// `entry.posted` v1 — 이벤트 모양과 받는 쪽의 payload 해석(F11 §7).
import { type DomainEvent, Result, ValidationError } from "@pf/kernel";

export const ENTRY_POSTED_TYPE = "entry.posted";
export const ENTRY_POSTED_VERSION = 1;

export type AuthorKind = "anonymous" | "user";

export type EntryPosted = {
	readonly entryId: string;
	readonly displayName: string;
	readonly body: string;
	readonly authorKind: AuthorKind;
	/** ISO 8601 UTC. */
	readonly createdAt: string;
	/** 로그인 글에만 있다. */
	readonly authorUserId?: string;
};

export type EntryPostedEvent = DomainEvent & {
	readonly aggregateType: "entry";
	readonly payload: EntryPosted;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseEntryPosted(
	payload: unknown,
): Result<EntryPosted, ValidationError> {
	const invalid = (field: string) =>
		Result.err(
			new ValidationError({
				message: `entry.posted 의 ${field} 가 올바르지 않다`,
			}),
		);
	if (typeof payload !== "object" || payload === null) {
		return invalid("payload");
	}
	const { entryId, displayName, body, authorKind, createdAt, authorUserId } =
		payload as Record<string, unknown>;
	if (typeof entryId !== "string" || !UUID.test(entryId)) {
		return invalid("entryId");
	}
	if (typeof displayName !== "string") {
		return invalid("displayName");
	}
	if (typeof body !== "string") {
		return invalid("body");
	}
	if (authorKind !== "anonymous" && authorKind !== "user") {
		return invalid("authorKind");
	}
	if (typeof createdAt !== "string" || Number.isNaN(Date.parse(createdAt))) {
		return invalid("createdAt");
	}
	if (authorUserId !== undefined && typeof authorUserId !== "string") {
		return invalid("authorUserId");
	}
	return Result.ok({
		entryId,
		displayName,
		body,
		authorKind,
		createdAt,
		...(authorUserId !== undefined && { authorUserId }),
	});
}
