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
