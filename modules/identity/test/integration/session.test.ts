// 세션 통합 시험 골격(S2-1·S2-2) — 이름만 표시한 todo 다. 실제 Postgres 가 필요한 본문은 구현 행이 채운다.
import { describe, test } from "bun:test";

describe("세션 발급·갱신", () => {
	test.todo("S2-1 토큰 원문은 DB 와 덤프 어디에도 없다");
	test.todo("S2-1 마지막 사용 후 1시간 미만이면 last_seen_at 이 바뀌지 않는다");
	test.todo("S2-2 만료된 쿠키는 새 익명 세션으로 바뀐다");
});
