// SessionRepository·SessionLookup 의 계약 스위트. 운영 구현(PgSessionRepository)이 같은 스위트를 L3 로 돈다.
import { beforeEach, describe, expect, test } from "bun:test";
import { ConflictError } from "@pf/kernel";
import { SessionId } from "../../src/domain/session-id";
import type { UserAccount } from "../../src/domain/user-account";
import { UserId } from "../../src/domain/user-id";
import type { SessionLookup } from "../../src/port/session-lookup";
import type { SessionRepository } from "../../src/port/session-repository";
import {
	at,
	DAY_MS,
	HOUR_MS,
	sessionOf,
	tokenHashOf,
	USER_UUID,
	userOf,
} from "./builders";

export type ContractSubject = {
	readonly repository: SessionRepository;
	readonly lookup: SessionLookup;
	/** 로그인 세션이 가리킬 사용자 행을 저장소에 심는다. */
	readonly seedUser: (user: UserAccount) => Promise<void> | void;
};

export function sessionStoreContract(
	name: string,
	make: () => Promise<ContractSubject> | ContractSubject,
): void {
	describe(`SessionRepository·SessionLookup 계약 — ${name}`, () => {
		let subject: ContractSubject;
		beforeEach(async () => {
			subject = await make();
		});

		describe("add·findWithUserByTokenHash", () => {
			test("저장한 익명 세션을 해시로 찾는다 — user 는 null", async () => {
				const session = sessionOf({ tokenHash: tokenHashOf(1) });
				await subject.repository.add(session);
				const found = await subject.lookup.findWithUserByTokenHash(
					tokenHashOf(1),
				);
				expect(found?.user).toBeNull();
				expect(found?.session.id.equals(session.id)).toBe(true);
				expect(found?.session.userId).toBeNull();
				expect(found?.session.expiresAt.getTime()).toBe(
					session.expiresAt.getTime(),
				);
				expect(found?.session.lastSeenAt.getTime()).toBe(
					session.lastSeenAt.getTime(),
				);
			});

			test("없는 해시는 null", async () => {
				expect(
					await subject.lookup.findWithUserByTokenHash(tokenHashOf(9)),
				).toBeNull();
			});

			test("만료된 세션도 그대로 돌려준다 — 만료 판정은 usecase 몫", async () => {
				await subject.repository.add(
					sessionOf({ tokenHash: tokenHashOf(1), expiresAt: at(-1) }),
				);
				const found = await subject.lookup.findWithUserByTokenHash(
					tokenHashOf(1),
				);
				expect(found?.session.expiresAt.getTime()).toBe(at(-1).getTime());
			});

			test("같은 token_hash 를 다른 id 로 저장하면 ConflictError", async () => {
				await subject.repository.add(sessionOf({ tokenHash: tokenHashOf(1) }));
				const other = sessionOf({
					id: SessionId.of("01900000-0000-7000-8000-0000000000bb"),
					tokenHash: tokenHashOf(1),
				});
				await expect(subject.repository.add(other)).rejects.toBeInstanceOf(
					ConflictError,
				);
			});

			test("같은 id 를 다른 token_hash 로 저장하면 ConflictError", async () => {
				await subject.repository.add(sessionOf({ tokenHash: tokenHashOf(1) }));
				await expect(
					subject.repository.add(sessionOf({ tokenHash: tokenHashOf(2) })),
				).rejects.toBeInstanceOf(ConflictError);
			});

			test("로그인 세션은 사용자 행과 함께 돌려준다", async () => {
				const user = userOf();
				await subject.seedUser(user);
				await subject.repository.add(
					sessionOf({ tokenHash: tokenHashOf(1), userId: user.id }),
				);
				const found = await subject.lookup.findWithUserByTokenHash(
					tokenHashOf(1),
				);
				expect(found?.user?.id.equals(user.id)).toBe(true);
				expect(found?.user?.githubId.equals(user.githubId)).toBe(true);
				expect(found?.user?.login).toBe(user.login);
			});

			test("사용자 행이 없는 로그인 세션은 세션과 user null 을 돌려준다(orphan)", async () => {
				await subject.repository.add(
					sessionOf({
						tokenHash: tokenHashOf(1),
						userId: UserId.of(USER_UUID),
					}),
				);
				const found = await subject.lookup.findWithUserByTokenHash(
					tokenHashOf(1),
				);
				expect(found?.session.userId?.value).toBe(USER_UUID);
				expect(found?.user).toBeNull();
			});
		});

		describe("touchIfStale — last_seen_at <= now - interval AND expires_at > now", () => {
			const NOW = at(10 * HOUR_MS);
			const NEW_EXPIRES = at(10 * HOUR_MS + 7 * DAY_MS);

			const seed = async (over: { lastSeenAt: Date; expiresAt: Date }) => {
				const session = sessionOf({ tokenHash: tokenHashOf(1), ...over });
				await subject.repository.add(session);
				return session;
			};
			const reload = async () => {
				const found = await subject.lookup.findWithUserByTokenHash(
					tokenHashOf(1),
				);
				if (found === null) throw new Error("세션이 있어야 한다");
				return found.session;
			};

			test("정확히 간격만큼 지났으면 갱신하고 true", async () => {
				const session = await seed({
					lastSeenAt: at(9 * HOUR_MS),
					expiresAt: at(7 * DAY_MS),
				});
				expect(
					await subject.repository.touchIfStale(
						session.id,
						NOW,
						NEW_EXPIRES,
						HOUR_MS,
					),
				).toBe(true);
				const after = await reload();
				expect(after.lastSeenAt.getTime()).toBe(NOW.getTime());
				expect(after.expiresAt.getTime()).toBe(NEW_EXPIRES.getTime());
			});

			test("간격보다 1ms 모자라면 false 이고 값이 그대로다", async () => {
				const session = await seed({
					lastSeenAt: at(9 * HOUR_MS + 1),
					expiresAt: at(7 * DAY_MS),
				});
				expect(
					await subject.repository.touchIfStale(
						session.id,
						NOW,
						NEW_EXPIRES,
						HOUR_MS,
					),
				).toBe(false);
				const after = await reload();
				expect(after.lastSeenAt.getTime()).toBe(at(9 * HOUR_MS + 1).getTime());
				expect(after.expiresAt.getTime()).toBe(at(7 * DAY_MS).getTime());
			});

			test("만료 시각이 now 와 같으면 갱신하지 않는다 — 만료된 세션을 살리지 못한다", async () => {
				const session = await seed({
					lastSeenAt: at(0),
					expiresAt: NOW,
				});
				expect(
					await subject.repository.touchIfStale(
						session.id,
						NOW,
						NEW_EXPIRES,
						HOUR_MS,
					),
				).toBe(false);
				expect((await reload()).expiresAt.getTime()).toBe(NOW.getTime());
			});

			test("만료 1ms 전이면 갱신한다", async () => {
				const session = await seed({
					lastSeenAt: at(0),
					expiresAt: at(10 * HOUR_MS + 1),
				});
				expect(
					await subject.repository.touchIfStale(
						session.id,
						NOW,
						NEW_EXPIRES,
						HOUR_MS,
					),
				).toBe(true);
			});

			test("없는 세션은 오류가 아니라 false", async () => {
				expect(
					await subject.repository.touchIfStale(
						sessionOf().id,
						NOW,
						NEW_EXPIRES,
						HOUR_MS,
					),
				).toBe(false);
			});
		});
	});
}
