// 시험용 값 만들기 — 도메인 객체를 한 줄로 얻는다. 시계·난수를 읽지 않는다.
import { Result } from "@pf/kernel";
import { DisplayName } from "../../src/domain/display-name";
import { GithubId } from "../../src/domain/github-id";
import { RawSessionToken } from "../../src/domain/raw-session-token";
import { Session, type SessionProps } from "../../src/domain/session";
import { SessionId } from "../../src/domain/session-id";
import { TokenHash } from "../../src/domain/token-hash";
import { UserAccount } from "../../src/domain/user-account";
import { UserId } from "../../src/domain/user-id";

export const T0 = new Date("2026-01-01T00:00:00.000Z");
export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

export const SESSION_UUID = "01900000-0000-7000-8000-000000000001";
export const USER_UUID = "01900000-0000-7000-8000-0000000000aa";

export const at = (offsetMs: number): Date => new Date(T0.getTime() + offsetMs);

/**
 * 액터 픽스처용 고정 날짜(2026-12, UTC) — `new Date(y, m, …)` 는 월이 0 기반이고 시간대를 타서 쓰지 않는다.
 * 선후 관계: createdAt < lastSeenAt(+10분) < expiresAt(+1시간), createdAt < lastLoginAt(+5일).
 * `Date` 는 가변이라 상수로 내보내면 시험 파일들이 한 인스턴스를 공유하고, 한 곳의 `setTime` 이 모두를 바꾼다.
 * 그래서 호출마다 새 인스턴스를 만든다(파일마다 한 번 호출해 자기 값을 갖는다).
 */
export function fixtureDates(): {
	createdAt: Date;
	expiresAt: Date;
	lastSeenAt: Date;
	lastLoginAt: Date;
} {
	return {
		createdAt: new Date(Date.UTC(2026, 11, 3, 15, 46, 40)),
		expiresAt: new Date(Date.UTC(2026, 11, 3, 16, 46, 40)),
		lastSeenAt: new Date(Date.UTC(2026, 11, 3, 15, 56, 40)),
		lastLoginAt: new Date(Date.UTC(2026, 11, 8, 15, 46, 40)),
	};
}

/** 같은 바이트로 채운 32바이트 해시. fill 이 다르면 해시가 다르다. */
export function tokenHashOf(fill: number): TokenHash {
	return Result.unwrapOrThrow(TokenHash.from(new Uint8Array(32).fill(fill)));
}

/** 문자 집합·길이가 맞는 43자 토큰 원문. seed 가 다르면 원문이 다르다. */
export function rawTokenOf(seed: string): RawSessionToken {
	return Result.unwrapOrThrow(
		RawSessionToken.from(seed.repeat(43).slice(0, 43)),
	);
}

export function sessionOf(over: Partial<SessionProps> = {}): Session {
	return Session.of({
		id: SessionId.of(SESSION_UUID),
		tokenHash: tokenHashOf(1),
		userId: null,
		createdAt: T0,
		lastSeenAt: T0,
		expiresAt: at(7 * DAY_MS),
		...over,
	});
}

export function userOf(
	over: Partial<{ id: UserId; githubId: GithubId; login: string }> = {},
): UserAccount {
	return UserAccount.of({
		id: UserId.of(USER_UUID),
		githubId: Result.unwrapOrThrow(GithubId.from(42n)),
		login: "octocat",
		displayName: Result.unwrapOrThrow(DisplayName.create("옥토캣")),
		createdAt: T0,
		lastLoginAt: T0,
		...over,
	});
}
