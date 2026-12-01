// identity domain 시험 골격(S2-1·S2-3) — 이름만 표시한 todo 다. 본문은 구현 행이 채운다.
import { describe, test } from "bun:test";

describe("identity domain", () => {
	test.todo("S2-3 DisplayName 은 2~20자만 허용한다");
	test.todo("S2-1 RawSessionToken.toString 은 원문을 마스킹한다");
	test.todo("S2-1 TokenHash.equals 는 바이트 내용으로 비교한다");
	test.todo("S2-1 Session.isExpired 는 expires_at 과 같은 시각을 만료로 본다");
	test.todo("S2-1 ActorKey 는 session:<id> · user:<id> 형식이다");
});
