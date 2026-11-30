// identity service 시험 골격(S2-1~S2-4) — 이름만 표시한 todo 다. 본문은 구현 행이 채운다.
import { describe, test } from "bun:test";

describe("identity service 정책", () => {
	test.todo(
		"S2-1 SessionPolicy 는 만료 시각을 계산하고 1시간 갱신 경계를 지킨다",
	);
	test.todo("S2-3 ReturnToSanitizer 는 오픈 리다이렉트를 막는다");
	test.todo(
		"S2-3 PkceService 는 RFC 7636 부록 B 벡터와 같은 challenge 를 낸다",
	);
	test.todo(
		"S2-4 AdminPolicy 는 로그인 이름이 같아도 숫자 ID 가 다르면 거절한다",
	);
	test.todo("S2-1 ActorFactory 는 세션·사용자·관리자 여부로 행위자를 조립한다");
});
