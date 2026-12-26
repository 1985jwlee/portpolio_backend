/** 전달 usecase 가 쓰는 로그 모양 — observability 의 Logger 가 구조적으로 만족한다. */
export interface EventsLog {
	error(msg: string, fields?: Readonly<Record<string, unknown>>): void;
}
