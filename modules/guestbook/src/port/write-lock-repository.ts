// 쓰기 잠금 저장 포트 — 명령이 자기 트랜잭션 안에서 읽고 바꾼다.
import type { TxContext } from "@pf/db";
import type { WriteLock } from "./write-lock-reader.ts";

export interface WriteLockRepository {
	/** 행이 없으면 열림이다. */
	read(tx: TxContext): Promise<WriteLock>;
	/** 행이 없으면 만들고 있으면 버전을 1 올린다. 바뀐 뒤의 버전을 돌려준다. */
	set(tx: TxContext, next: WriteLock): Promise<{ readonly version: number }>;
}
