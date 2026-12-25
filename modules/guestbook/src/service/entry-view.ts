// 공개 응답의 글 모양(03 §4.1) — 작성 응답과 목록이 같은 조립을 쓴다.
import type { Instant, Uuid } from "@pf/kernel";
import type { AuthorKind } from "../domain/entry-posted.ts";

export type EntryView = {
	readonly id: Uuid;
	readonly displayName: string;
	readonly body: string;
	readonly authorKind: AuthorKind;
	readonly status: "visible";
	readonly reactions: Readonly<Record<string, number>>;
	readonly myReactions: readonly string[];
	readonly isMine: boolean;
	readonly canEdit: boolean;
	readonly version: number;
	readonly createdAt: string;
	readonly updatedAt: string;
};

export type EntryPage = {
	readonly items: EntryView[];
	readonly nextCursor: string | null;
};

export function toEntryView(source: {
	readonly id: Uuid;
	readonly displayName: string;
	readonly body: string;
	readonly authorKind: AuthorKind;
	readonly isMine: boolean;
	readonly version: number;
	readonly createdAt: Instant;
	readonly updatedAt: Instant;
}): EntryView {
	return {
		id: source.id,
		displayName: source.displayName,
		body: source.body,
		authorKind: source.authorKind,
		status: "visible",
		// 반응·수정 경로가 아직 없다(D7). 화면에 동작하지 않는 버튼이 보이지 않게 canEdit 은 false 다.
		reactions: {},
		myReactions: [],
		isMine: source.isMine,
		canEdit: false,
		version: source.version,
		createdAt: source.createdAt.toISOString(),
		updatedAt: source.updatedAt.toISOString(),
	};
}
