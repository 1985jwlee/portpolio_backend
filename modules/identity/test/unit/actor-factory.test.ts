// 직접 작성(H): ActorFactory.build 시험에 쓰는 import.
import { describe, expect, test } from "bun:test";
import { Result } from "@pf/kernel";
import { GithubId } from "../../src";
import { AdminActor, AnonymousActor, UserActor } from "../../src/domain/actor";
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

// 직접 작성(H): 날짜 데이터를 테스트하기 쉽게 한곳에서 처리하고, 각 항목에서 입력하지 않도록 한다.
const createdAt = new Date(Date.UTC(2026, 11, 3, 15, 46, 40));
const expiresAt = new Date(Date.UTC(2026, 11, 3, 16, 46, 40));
const lastSeenAt = new Date(Date.UTC(2026, 11, 3, 15, 56, 40));

const session = sessionOf({
	id: sessionId,
	userId: user.id,
	createdAt,
	expiresAt,
	lastSeenAt,
	tokenHash: tokenHashOf(1000),
});
// 직접 작성 끝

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
