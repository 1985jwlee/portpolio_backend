// OAuth state 코덱 시험 골격(S2-3) — 이름만 표시한 todo 다. 본문은 구현 행이 채운다.
import { describe, test } from "bun:test";

describe("HmacOAuthStateCodec", () => {
	test.todo("S2-3 seal 한 값은 open 으로 되돌아온다");
	test.todo("S2-3 변조된 값은 oauth_state_invalid 다");
	test.todo("S2-3 만료된 값은 oauth_state_expired 다");
	test.todo(
		"S2-3 서명 비교는 길이가 달라도 timingSafeEqual 에서 던지지 않는다",
	);
});
