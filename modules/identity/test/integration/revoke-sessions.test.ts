// 세션 폐기 통합 시험 골격(S2-6) — 이름만 표시한 todo 다. 실제 Postgres 가 필요한 본문은 구현 행이 채운다.
import { describe, test } from "bun:test";

describe("세션 폐기", () => {
	test.todo("AC-022 폐기 뒤 기존 쿠키는 새 익명 세션으로 바뀐다");
	test.todo("S2-6 --dry-run 은 아무것도 바꾸지 않는다");
	test.todo("S2-6 같은 범위를 다시 폐기해도 결과가 같다");
	test.todo("S2-6 롤백되면 감사 행도 남지 않는다");
});
