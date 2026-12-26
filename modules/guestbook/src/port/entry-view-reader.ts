// 목록 읽기 모델의 조회 포트.
import type { Instant, Uuid } from "@pf/kernel";
import type { AuthorKind } from "../domain/entry-posted.ts";

export type EntryViewRow = {
	readonly entryId: Uuid;
	readonly displayName: string;
	readonly body: string;
	readonly version: number;
	readonly authorKind: AuthorKind;
	readonly authorActorKey: string | null;
	readonly createdAt: Instant;
	readonly updatedAt: Instant;
};

export interface EntryViewReader {
	/** 보이는 글을 id 내림차순으로 준다. `afterId` 가 있으면 그보다 작은 id 부터다. */
	page(afterId: Uuid | undefined, limit: number): Promise<EntryViewRow[]>;
}
