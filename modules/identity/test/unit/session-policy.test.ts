import { describe, expect, test } from "bun:test";
import { Result, ValidationError } from "@pf/kernel";
import { SessionPolicy } from "../../src/service/session-policy";
import {
	at,
	DAY_MS,
	HOUR_MS,
	sessionOf,
	T0,
	userOf,
} from "../support/builders";

const policyOf = (days: number) =>
	Result.unwrapOrThrow(SessionPolicy.create(days));

describe("SessionPolicy.create — 일 수는 1 이상의 정수", () => {
	test.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
		"%p → Err(ValidationError) — 발급 즉시 만료 세션을 만들지 못한다",
		(days) => {
			const r = SessionPolicy.create(days);
			expect(r.ok).toBe(false);
			if (r.ok) throw new Error("실패해야 한다");
			expect(r.error).toBeInstanceOf(ValidationError);
		},
	);

	test("1 은 ok — 경계", () => {
		expect(SessionPolicy.create(1).ok).toBe(true);
	});
});

describe("SessionPolicy 파생 값", () => {
	test("7일이면 ttl·쿠키 Max-Age 가 7일이고 갱신 간격은 1시간이다", () => {
		const policy = policyOf(7);
		expect(policy.ttlMs).toBe(7 * DAY_MS);
		expect(policy.cookieMaxAgeSeconds).toBe(7 * 86400);
		expect(policy.touchIntervalMs).toBe(HOUR_MS);
	});

	test("expiresAtFrom 은 now + ttl 이고 now 를 바꾸지 않는다", () => {
		const now = new Date(T0.getTime());
		const expires = policyOf(3).expiresAtFrom(now);
		expect(expires.getTime()).toBe(T0.getTime() + 3 * DAY_MS);
		expect(now.getTime()).toBe(T0.getTime());
	});

	test("상한은 두지 않는다 — 거대한 일 수는 Invalid Date 를 만들지만 그 세션은 만료로 판정된다(fail-closed)", () => {
		const expiresAt = policyOf(1e12).expiresAtFrom(T0);
		expect(Number.isNaN(expiresAt.getTime())).toBe(true);
		expect(sessionOf({ expiresAt }).isExpired(T0)).toBe(true);
	});

	test("shouldTouch 는 정확히 1시간에서 true, 1ms 모자라면 false", () => {
		const policy = policyOf(7);
		const session = sessionOf({ lastSeenAt: T0 });
		expect(policy.shouldTouch(session, at(HOUR_MS))).toBe(true);
		expect(policy.shouldTouch(session, at(HOUR_MS - 1))).toBe(false);
	});
});

describe("UserAccount", () => {
	test("생성한 필드를 그대로 보관하고 버전은 0 이다", () => {
		const user = userOf({ login: "hubot" });
		expect(user.login).toBe("hubot");
		expect(user.githubId.value).toBe(42n);
		expect(user.displayName.value).toBe("옥토캣");
		expect(user.createdAt).toBe(T0);
		expect(user.lastLoginAt).toBe(T0);
		expect(user.version).toBe(0);
	});
});
