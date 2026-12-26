// 목록 읽기 모델의 갱신 포트 — 프로젝터만 쓴다. 조회 쪽의 쓰기는 DB 권한이 막는다.
import type { TxContext } from "@pf/db";
import type { EntryViewRow } from "./entry-view-reader.ts";

export type PostedEntryView = EntryViewRow & { readonly seq: number };

export interface EntryViewWriter {
	/** 새 행을 넣으면 참, 이미 있으면 아무것도 바꾸지 않고 거짓이다. */
	addPosted(tx: TxContext, row: PostedEntryView): Promise<boolean>;
}
