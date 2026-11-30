import { describe, expect, test } from "bun:test";
import { ActorKey } from "../../src/domain/actor-key";
import { SessionId } from "../../src/domain/session-id";
import { UserId } from "../../src/domain/user-id";
import {
	at,
	DAY_MS,
	HOUR_MS,
	SESSION_UUID,
	sessionOf,
	tokenHashOf,
	USER_UUID,
} from "../support/builders";

describe("Session.isExpired — expires_at <= now", () => {
	const session = sessionOf({ expiresAt: at(1000) });

	test("now 가 만료 시각과 같으면 만료다", () => {
		expect(session.isExpired(at(1000))).toBe(true);
	});

	test("만료 1ms 전이면 유효하다", () => {
		expect(session.isExpired(at(999))).toBe(false);
	});

	test("만료 1ms 뒤면 만료다", () => {
		expect(session.isExpired(at(1001))).toBe(true);
	});

	test("만료 시각이 잘못된 값(Invalid Date)이면 만료로 본다 — NaN 비교가 false 라 영원히 안 만료되는 것을 막는다", () => {
		const broken = sessionOf({ expiresAt: new Date(Number.NaN) });
		expect(broken.isExpired(at(0))).toBe(true);
	});
});

describe("Session.needsTouch — last_seen_at <= now - interval", () => {
	const session = sessionOf({ lastSeenAt: at(0) });

	test("정확히 간격만큼 지났으면 갱신 대상이다", () => {
		expect(session.needsTouch(at(HOUR_MS), HOUR_MS)).toBe(true);
	});

	test("간격보다 1ms 모자라면 갱신하지 않는다 — 1시간 미만엔 불변", () => {
		expect(session.needsTouch(at(HOUR_MS - 1), HOUR_MS)).toBe(false);
	});

	test("간격을 넘기면 갱신 대상이다", () => {
		expect(session.needsTouch(at(HOUR_MS + 1), HOUR_MS)).toBe(true);
	});
});

describe("Session.touch·revoke — 새 값을 돌려주고 원본은 불변", () => {
	const original = sessionOf({
		userId: UserId.of(USER_UUID),
		createdAt: at(-DAY_MS),
		lastSeenAt: at(0),
		expiresAt: at(DAY_MS),
	});

	test("touch 는 마지막 사용을 now 로, 만료를 now + ttl 로 옮기고 나머지는 보존한다", () => {
		const now = at(2 * HOUR_MS);
		const touched = original.touch(now, 7 * DAY_MS);
		expect(touched).not.toBe(original);
		expect(touched.lastSeenAt.getTime()).toBe(now.getTime());
		expect(touched.expiresAt.getTime()).toBe(now.getTime() + 7 * DAY_MS);
		expect(touched.id.equals(original.id)).toBe(true);
		expect(touched.tokenHash).toBe(original.tokenHash);
		expect(touched.userId).toBe(original.userId);
		expect(touched.createdAt).toBe(original.createdAt);
		// 원본은 그대로다.
		expect(original.lastSeenAt.getTime()).toBe(at(0).getTime());
		expect(original.expiresAt.getTime()).toBe(at(DAY_MS).getTime());
	});

	test("revoke 직후 같은 시각에 만료다 — 폐기는 즉시 만료", () => {
		const now = at(HOUR_MS);
		expect(original.isExpired(now)).toBe(false);
		const revoked = original.revoke(now);
		expect(revoked.isExpired(now)).toBe(true);
		expect(revoked.expiresAt.getTime()).toBe(now.getTime());
		// 원본은 여전히 유효하다.
		expect(original.isExpired(now)).toBe(false);
	});
});

describe("Session.isAnonymous·actorKey", () => {
	test("익명 세션은 session:<id> 키다", () => {
		const session = sessionOf({ userId: null });
		expect(session.isAnonymous()).toBe(true);
		expect(session.actorKey().value).toBe(`session:${SESSION_UUID}`);
		expect(session.actorKey().kind()).toBe("session");
	});

	test("로그인 세션은 user:<userId> 키다 — 세션 id 가 아니다", () => {
		const session = sessionOf({ userId: UserId.of(USER_UUID) });
		expect(session.isAnonymous()).toBe(false);
		expect(session.actorKey().value).toBe(`user:${USER_UUID}`);
		expect(session.actorKey().kind()).toBe("user");
	});

	test("낙관적 잠금 버전은 0 으로 고정이다", () => {
		expect(sessionOf().version).toBe(0);
	});

	test("해시를 그대로 보관한다", () => {
		const hash = tokenHashOf(9);
		expect(sessionOf({ tokenHash: hash }).tokenHash).toBe(hash);
	});
});

describe("ActorKey", () => {
	test("같은 키는 equals true", () => {
		const a = ActorKey.forSession(SessionId.of("x"));
		const b = ActorKey.forSession(SessionId.of("x"));
		expect(a.equals(b)).toBe(true);
	});

	test("같은 id 문자열이어도 session 키와 user 키는 다르다", () => {
		const s = ActorKey.forSession(SessionId.of("x"));
		const u = ActorKey.forUser(UserId.of("x"));
		expect(s.value).toBe("session:x");
		expect(u.value).toBe("user:x");
		expect(s.equals(u)).toBe(false);
	});
});
