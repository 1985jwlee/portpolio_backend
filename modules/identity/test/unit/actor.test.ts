// 직접 작성(H): Actor·ActorKey 시험에 쓰는 import.
import { describe, expect, test } from "bun:test";
import { Result } from "@pf/kernel";
import { AdminActor, AnonymousActor, UserActor } from "../../src/domain/actor";
import { ActorKey } from "../../src/domain/actor-key";
import { DisplayName } from "../../src/domain/display-name";
import { GithubId } from "../../src/domain/github-id";
import { SessionId } from "../../src/domain/session-id";
import { UserId } from "../../src/domain/user-id";
import { SESSION_UUID, USER_UUID } from "../support/builders";

// 직접 작성 끝

// 직접 작성(H): 시험 공용 값 — 세션·사용자 id, 사용자 필드, 익명·사용자 props.
const sessionId = SessionId.of(SESSION_UUID);
const userId = UserId.of(USER_UUID);
const fields = {
	userId,
	githubId: Result.unwrapOrThrow(GithubId.from(42n)),
	displayName: Result.unwrapOrThrow(DisplayName.create("옥토캣")),
};
const anonProps = { actorKey: ActorKey.forSession(sessionId), sessionId };
const userProps = { actorKey: ActorKey.forUser(userId), sessionId, ...fields };
// 직접 작성 끝

// 직접 작성(H): Actor 계열(Anonymous·User·Admin)이 isAdmin 을 props 가 아니라 클래스로 정하는지 보는 시험(DV-044).
describe("Actor 클래스는 isAdmin 을 스스로 정한다", () => {
	test("UserActor 는 isAdmin 을 props 로 받지 않는다(타입)", () => {
		const u = new UserActor(userProps);
		expect(u.kind === "user" && u.isAdmin === false).toBe(true);
		expect(u instanceof AdminActor).toBe(false);
	});

	test("UserActor 는 isAdmin 을 props 로 받지 않는다", () => {
		// @ts-expect-error — isAdmin 은 ActorProps 에 없다(DV-044)
		const fu = new UserActor({ ...userProps, isAdmin: true });
		expect(fu.isAdmin).toBe(false);
	});

	test("AnonymousActor 는 isAdmin 을 props 로 받지 않는다(타입)", () => {
		const a = new AnonymousActor(anonProps);
		expect(a.kind === "anonymous" && a.isAdmin === false).toBe(true);
	});

	test("AnonymousActor 는 isAdmin 을 props 로 받지 않는다", () => {
		// @ts-expect-error — isAdmin 은 ActorProps 에 없다(DV-044)
		const fa = new AnonymousActor({ ...anonProps, isAdmin: true });
		expect(fa.isAdmin).toBe(false);
	});

	test("AdminActor 는 isAdmin 을 props 로 받지 않는다(타입)", () => {
		const ad = new AdminActor(userProps);
		expect(ad.kind === "user" && ad.isAdmin).toBe(true);
		expect(ad instanceof UserActor).toBe(false);
	});

	test("AdminActor 는 isAdmin 을 props 로 받지 않는다", () => {
		// @ts-expect-error — isAdmin 은 ActorProps 에 없다(DV-044)
		const fu = new AdminActor({ ...userProps, isAdmin: false });
		expect(fu.isAdmin).toBe(true);
	});
});
// 직접 작성 끝

// 직접 작성(H): ActorKey.kind()·id() 가 콜론이 든 id 에서도 맞는지 보는 시험.
describe("ActorKey.kind·id", () => {
	test("종류", () => {
		const s = ActorKey.forSession(sessionId);
		const u = ActorKey.forUser(userId);
		expect(s.kind() === "session").toBe(true);
		expect(u.kind() === "user").toBe(true);
	});
	test("ID", () => {
		const s = ActorKey.forSession(sessionId);
		const u = ActorKey.forUser(userId);
		expect(s.id() === sessionId.value).toBe(true);
		expect(u.id() === userId.value).toBe(true);
	});
	test("ID with :", () => {
		const coluid = UserId.of("a:b:c");
		const colsid = SessionId.of("a:b:c");
		const u = ActorKey.forUser(coluid);
		const s = ActorKey.forSession(colsid);
		expect(u.id() === "a:b:c").toBe(true);
		expect(u.kind() === "user").toBe(true);
		expect(s.id() === "a:b:c").toBe(true);
		expect(s.kind() === "session").toBe(true);
	});
	test("종류와 ID가 중첩", () => {
		const coluid = UserId.of("session:a:b:c");
		const colsid = SessionId.of("user:a:b:c");
		const u = ActorKey.forUser(coluid);
		const s = ActorKey.forSession(colsid);
		expect(u.id() === "session:a:b:c").toBe(true);
		expect(u.kind() === "user").toBe(true);
		expect(s.id() === "user:a:b:c").toBe(true);
		expect(s.kind() === "session").toBe(true);
	});
});
// 직접 작성 끝
