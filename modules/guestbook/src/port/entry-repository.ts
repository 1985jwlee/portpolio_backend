// 글 쓰기 모델 저장 포트.
import type { TxContext } from "@pf/db";
import type { Entry } from "../domain/entry.ts";

export interface EntryRepository {
	add(tx: TxContext, entry: Entry): Promise<void>;
}
