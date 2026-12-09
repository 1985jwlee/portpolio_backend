// 직접 작성(H): ActorFactory.build 시험에 쓰는 import.
import { describe, expect, test } from "bun:test";
import { Result } from "@pf/kernel";
import { GithubId } from "../../src";
import { AdminActor, AnonymousActor, UserActor } from "../../src/domain/actor";
import { SessionId } from "../../src/domain/session-id";
import { UserId } from "../../src/domain/user-id";
import { ActorFactory } from "../../src/service/actor-factory";
import {
	// AI 수정: 날짜 상수를 `support/builders.ts` 로 옮기면서 아래 `fixtureDates` 를 import 에 더했다.
	fixtureDates,
	SESSION_UUID,
	sessionOf,
	tokenHashOf,
	USER_UUID,
	userOf,
} from "../support/builders";

// 직접 작성 끝

// 직접 작성(H): 시험 공용 값 — factory, 세션·사용자 id, 사용자, 로그인 세션.
const sessionId = SessionId.of(SESSION_UUID);
const userId = UserId.of(USER_UUID);
const factory = new ActorFactory();

const user = userOf({
	id: userId,
	login: "abcd",
	githubId: Result.unwrapOrThrow(GithubId.from(42n)),
});

// AI 수정: 아래 날짜 정의 구간은 별도 H 시작 마커 없이 바깥 H 블록(「시험 공용 값」으로 시작)에 속한다 — H 블록을 중첩하면 짝을 평면으로 읽는 도구가 시험 본문을 H 밖으로 읽기 때문이다(리뷰 지적). 바로 아래 한 줄의 설명 문장은 사용자 작성(H)이고 그대로 뒀다.
// 날짜 데이터를 테스트하기 쉽게 한곳에서 처리하고, 각 항목에서 입력하지 않도록 한다.
// AI 수정: 날짜 값의 정의를 `support/builders.ts` 의 `fixtureDates()` 로 옮겼다(두 시험 파일이 같이 쓰고, 호출마다 새 `Date` 라 파일 간 공유가 없다). 값도 바꿨다 — 원래 `new Date(2026, 12, 3, …)` 는 월 인덱스 12(0 기반)라 2027-01-03 이었고 `TZ` 를 지정하면 UTC 시각도 달랐다(`bun test` 는 지정이 없으면 UTC). 지금은 `Date.UTC(2026, 11, …)` 로 시간대와 무관한 2026-12-03 이다. 아래 `sessionOf` 가 쓰는 이름은 유지했다. `sessionOf` 인자에서 `new Date(...)` 를 이 이름들로 바꾼 치환은 사용자 작성(H)이고, AI 는 이 정의 줄만 바꿨다.
const { createdAt, expiresAt, lastSeenAt } = fixtureDates();

const session = sessionOf({
	id: sessionId,
	userId: user.id,
	createdAt,
	expiresAt,
	lastSeenAt,
	tokenHash: tokenHashOf(1000),
});

describe("Actor Factory build", () => {
	test("익명 액터 생성", () => {
		const a = factory.build(session, null, false);
		expect(a.kind).toBe("anonymous");
		expect(a instanceof AnonymousActor).toBe(true);
	});

	test("일반 사용자 액터 생성", () => {
		const a = factory.build(session, user, false);
		expect(a.kind).toBe("user");
		expect(a instanceof UserActor).toBe(true);
	});

	test("관리자 액터 생성", () => {
		const a = factory.build(session, user, true);
		expect(a.kind).toBe("user");
		expect(a instanceof AdminActor).toBe(true);
	});

	test("익명 + 관리자 플래그는 무시 (fail-closed)", () => {
		const a = factory.build(session, null, true);
		expect(a.kind).toBe("anonymous");
		expect(a instanceof AdminActor).toBe(false);
	});

	test("필드 전달", () => {
		const a = factory.build(session, user, false);
		expect(a.actorKey.id()).toBe(user.id.value);
		expect(a.actorKey.kind()).toBe("user");
		expect(a.kind).toBe("user");
		expect(a.sessionId).toBe(session.id);
		expect(a instanceof UserActor).toBe(true);
		if (a instanceof UserActor === false) throw new Error("실패해야 한다");
		expect(a.displayName).toBe(user.displayName);
		expect(a.githubId).toBe(user.githubId);
		expect(a.isAdmin).toBe(false);
	});
	test("키 일치(회귀 가드)", () => {
		const a = factory.build(session, user, false);
		expect(a.actorKey.kind()).toBe(session.actorKey().kind());
		expect(a.actorKey.id()).toBe(session.actorKey().id());
	});
});
// 직접 작성 끝
