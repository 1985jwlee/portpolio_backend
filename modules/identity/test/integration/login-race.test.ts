// 로그인 경합 통합 시험 골격(S2-3) — 이름만 표시한 todo 다. 실제 Postgres 가 필요한 본문은 구현 행이 채운다.
import { describe, test } from "bun:test";

describe("동시 첫 로그인", () => {
	test.todo("S2-3 같은 github_id 로 동시에 로그인해도 계정은 한 건이다");
});
