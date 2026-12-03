// 직접 작성(H): ActorFactory.build 시험 골격 — 이름만 표시한 todo 다. 본문은 아직 없다.
import { describe, expect, test } from "bun:test";
import { ActorFactory } from "../../src/service/actor-factory";
import { sessionOf, userOf } from "../support/builders";
import { SessionId } from "../../src/domain/session-id";
import { UserId } from "../../src/domain/user-id";
import { SESSION_UUID, USER_UUID } from "../support/builders";
import { AdminActor, AnonymousActor, UserActor } from "../../src/domain/actor";

// 직접 작성 끝

// 직접 작성(H): 시험 공용 값 — 세션·사용자 id, 사용자 필드, 익명·사용자 props.
const sessionId = SessionId.of(SESSION_UUID);
const userId = UserId.of(USER_UUID);

const user = userOf({
	id: userId,
});
const session = sessionOf({
	id: sessionId,
	userId: user.id,
});

describe("Actor Factory build", () => {
	test.todo("익명 액터 생성", () => {
		const a = ActorFactory.build(session, null, false);
		expect(a.kind).toBe("anonymous");
		expect(a instanceof AnonymousActor).toBe(true);
	});

	test.todo("일반 사용자 액터 생성", () => {
		const a = ActorFactory.build(session, user, false);
		expect(a.kind).toBe("user");
		expect(a instanceof UserActor).toBe(true);
	});

	test.todo("관리자 액터 생성", () => {
		const a = ActorFactory.build(session, user, true);
		expect(a.kind).toBe("user");
		expect(a instanceof AdminActor).toBe(true);
	});

	test.todo("익명 + 관리자 플래그는 무시 (fail-closed)", () => {
		const a = ActorFactory.build(session, null, true);
		expect(a.kind).toBe("anonymous");
		expect(a instanceof AdminActor).toBe(false);
	});

	test.todo("필드 전달");
	test.todo("키 일치(회귀 가드)");
});
// 직접 작성 끝
