// 쓰기 잠금 조회 포트 — 조회가 쓰기 스키마를 읽는 등록된 예외(X5)다.
export type WriteLock = {
	readonly locked: boolean;
	readonly reason: string | null;
};

export interface WriteLockReader {
	/** 행이 없으면 열림이다. */
	read(): Promise<WriteLock>;
}
