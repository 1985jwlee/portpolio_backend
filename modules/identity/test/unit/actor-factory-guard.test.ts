// ActorFactory.build 의 보강 시험(TD-10 10-14) — actor-factory.test.ts 가 단언하지 않는 값과 키 동등성을 고정한다.
// 직접 작성 시험(actor-factory.test.ts)은 건드리지 않고 이 파일에 둔다. 오염 변이(userId 를 세션 id 로, 키를 다른 종류로)가 빨강이 되는지가 목적이다.
import { describe, expect, test } from "bun:test";
import { AdminActor, AnonymousActor, UserActor } from "../../src/domain/actor";
import { ActorKey } from "../../src/domain/actor-key";
import { SessionId } from "../../src/domain/session-id";
import { UserId } from "../../src/domain/user-id";
import { ActorFactory } from "../../src/service/actor-factory";
import {
	SESSION_UUID,
	sessionOf,
	tokenHashOf,
	USER_UUID,
	userOf,
} from "../support/builders";

const factory = new ActorFactory();
const sessionId = SessionId.of(SESSION_UUID);
const userId = UserId.of(USER_UUID);
const user = userOf();
const loggedIn = sessionOf({ userId, tokenHash: tokenHashOf(7) });
const anonymousSession = sessionOf({ userId: null });

describe("ActorFactory.build — 값 단언 (10-14 ①②③)", () => {
	test("일반 사용자: userId 는 사용자 id 이고 세션 id 가 아니다", () => {
		const actor = factory.build(loggedIn, user, false);
		expect(actor).toBeInstanceOf(UserActor);
		if (!(actor instanceof UserActor)) throw new Error("UserActor 여야 한다");
		expect(actor.userId.value).toBe(USER_UUID);
		expect(actor.userId.value).not.toBe(SESSION_UUID);
		expect(actor.sessionId.value).toBe(SESSION_UUID);
		expect(actor.githubId).toBe(user.githubId);
		expect(actor.displayName).toBe(user.displayName);
		expect(actor.actorKey.value).toBe(`user:${USER_UUID}`);
		expect(actor.isAdmin).toBe(false);
	});

	test("관리자: 키·userId·githubId·displayName·sessionId 가 사용자에서 온다", () => {
		const actor = factory.build(loggedIn, user, true);
		expect(actor).toBeInstanceOf(AdminActor);
		if (!(actor instanceof AdminActor)) throw new Error("AdminActor 여야 한다");
		expect(actor.userId.value).toBe(USER_UUID);
		expect(actor.sessionId.value).toBe(SESSION_UUID);
		expect(actor.githubId).toBe(user.githubId);
		expect(actor.displayName).toBe(user.displayName);
		expect(actor.actorKey.value).toBe(`user:${USER_UUID}`);
		expect(actor.isAdmin).toBe(true);
	});

	test("익명: 키는 session:<세션 id> 이고 userId 가 없는 세션을 쓴다", () => {
		expect(anonymousSession.userId).toBeNull();
		const actor = factory.build(anonymousSession, null, false);
		expect(actor).toBeInstanceOf(AnonymousActor);
		expect(actor.sessionId.value).toBe(SESSION_UUID);
		expect(actor.actorKey.value).toBe(`session:${SESSION_UUID}`);
		expect(actor.isAdmin).toBe(false);
	});

	test("익명 + 관리자 플래그: 키·sessionId 는 익명 그대로다 (fail-closed)", () => {
		const actor = factory.build(anonymousSession, null, true);
		expect(actor).toBeInstanceOf(AnonymousActor);
		expect(actor.actorKey.value).toBe(`session:${SESSION_UUID}`);
		expect(actor.isAdmin).toBe(false);
	});
});

describe("ActorFactory.build — 키 동등성 (10-14 ④)", () => {
	test("로그인 세션의 키와 equals 다 — ActorKey 중복 정의가 되살아나면 constructor 가 달라 빨강이다", () => {
		const actor = factory.build(loggedIn, user, false);
		expect(actor.actorKey.equals(loggedIn.actorKey())).toBe(true);
		expect(actor.actorKey).toBeInstanceOf(ActorKey);
	});

	test("익명 세션의 키와 equals 다", () => {
		const actor = factory.build(anonymousSession, null, false);
		expect(actor.actorKey.equals(anonymousSession.actorKey())).toBe(true);
	});

	test("종류가 다른 키와는 같지 않다", () => {
		const actor = factory.build(loggedIn, user, false);
		expect(actor.actorKey.equals(ActorKey.forSession(sessionId))).toBe(false);
	});
});
