// identity 라우트·가드 시험 골격(S2-2~S2-5) — 이름만 표시한 todo 다. apps/*/test 는 @pf/identity 를 임포트하지 않는다(B13).
import { describe, test } from "bun:test";

describe("identity 라우트", () => {
	test.todo("S2-2 세션 쿠키는 HttpOnly·SameSite 속성을 가진다");
	test.todo("S2-5 출처가 다르면 403 origin_mismatch 다");
	test.todo("S2-4 로그인이 필요한 경로는 로그인 없이 401 이다");
	test.todo("S2-5 한도를 넘으면 429 다");
	test.todo("S2-5 스키마에 맞지 않는 입력은 400 이다");
	test.todo("S2-4 RequireAdmin 은 관리자가 아니면 403 이다");
});
