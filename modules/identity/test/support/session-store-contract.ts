// SessionRepository·SessionLookup 의 계약 스위트. 운영 구현(PgSessionRepository)이 같은 스위트를 L3 로 돈다.
import { beforeEach, describe, expect, test } from "bun:test";
import type { TxContext, UnitOfWork } from "@pf/db";
import { AppError, ConflictError } from "@pf/kernel";
import { SessionId } from "../../src/domain/session-id";
import type { UserAccount } from "../../src/domain/user-account";
import { UserId } from "../../src/domain/user-id";
import type { SessionLookup } from "../../src/port/session-lookup";
import type { SessionRepository } from "../../src/port/session-repository";
import { captureAppError } from "../../src/usecase/capture-app-error";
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
	/** 쓰기 호출이 열 트랜잭션. in-memory 는 가짜, 운영 구현은 실제 PostgresUnitOfWork 다. */
	readonly uow: UnitOfWork;
};

/** 구현마다 달라지는 성질 — 계약 시험 하나만 이것으로 갈린다. */
export type SessionStoreTraits = {
	/** `user_id` 가 사용자 행을 가리켜야 하는가(Postgres 는 FK 가 있어 true, in-memory 는 orphan 을 허용해 false). */
	readonly userForeignKey: boolean;
};

/**
 * 쓰기 한 번을 `uow.run` 으로 연 tx 안에서 실행한다. 포트가 던진 `AppError` 는 `Err` 가 되어 롤백된 뒤
 * 여기서 다시 던져진다 — 그래서 `rejects.toBeInstanceOf(ConflictError)` 형 단언이 포트를 직접 부를 때와 같게 성립한다.
 */
async function write<T>(
	subject: ContractSubject,
	body: (tx: TxContext) => Promise<T>,
): Promise<T> {
	const outcome = await subject.uow.run((tx) =>
		captureAppError(() => body(tx)),
	);
	if (!outcome.ok) {
		throw outcome.error;
	}
	return outcome.value;
}

export function sessionStoreContract(
	name: string,
	make: () => Promise<ContractSubject> | ContractSubject,
	traits: SessionStoreTraits,
): void {
	describe(`SessionRepository·SessionLookup 계약 — ${name}`, () => {
		let subject: ContractSubject;
		beforeEach(async () => {
			subject = await make();
		});

		describe("add·findWithUserByTokenHash", () => {
			test("저장한 익명 세션을 해시로 찾는다 — user 는 null", async () => {
				const session = sessionOf({ tokenHash: tokenHashOf(1) });
				await write(subject, (tx) => subject.repository.add(tx, session));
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
				await write(subject, (tx) =>
					subject.repository.add(
						tx,
						sessionOf({ tokenHash: tokenHashOf(1), expiresAt: at(-1) }),
					),
				);
				const found = await subject.lookup.findWithUserByTokenHash(
					tokenHashOf(1),
				);
				expect(found?.session.expiresAt.getTime()).toBe(at(-1).getTime());
			});

			test("같은 token_hash 를 다른 id 로 저장하면 ConflictError", async () => {
				await write(subject, (tx) =>
					subject.repository.add(tx, sessionOf({ tokenHash: tokenHashOf(1) })),
				);
				const other = sessionOf({
					id: SessionId.of("01900000-0000-7000-8000-0000000000bb"),
					tokenHash: tokenHashOf(1),
				});
				await expect(
					write(subject, (tx) => subject.repository.add(tx, other)),
				).rejects.toBeInstanceOf(ConflictError);
			});

			test("같은 id 를 다른 token_hash 로 저장하면 ConflictError", async () => {
				await write(subject, (tx) =>
					subject.repository.add(tx, sessionOf({ tokenHash: tokenHashOf(1) })),
				);
				await expect(
					write(subject, (tx) =>
						subject.repository.add(
							tx,
							sessionOf({ tokenHash: tokenHashOf(2) }),
						),
					),
				).rejects.toBeInstanceOf(ConflictError);
			});

			test("로그인 세션은 사용자 행과 함께 돌려준다", async () => {
				const user = userOf();
				await subject.seedUser(user);
				await write(subject, (tx) =>
					subject.repository.add(
						tx,
						sessionOf({ tokenHash: tokenHashOf(1), userId: user.id }),
					),
				);
				const found = await subject.lookup.findWithUserByTokenHash(
					tokenHashOf(1),
				);
				expect(found?.user?.id.equals(user.id)).toBe(true);
				expect(found?.user?.githubId.equals(user.githubId)).toBe(true);
				expect(found?.user?.login).toBe(user.login);
			});

			// 사용자 행 없는 user_id — 구현의 성질(traits)에 따라 기대가 갈리는 유일한 시험이다.
			if (traits.userForeignKey) {
				test("사용자 행이 없는 user_id 로 add 하면 AppError 로 거부되고 ConflictError 가 아니다(재시도 대상이 아니다)", async () => {
					const failure = await write(subject, (tx) =>
						subject.repository.add(
							tx,
							sessionOf({
								tokenHash: tokenHashOf(1),
								userId: UserId.of(USER_UUID),
							}),
						),
					).then(
						() => null,
						(error: unknown) => error,
					);
					expect(failure).toBeInstanceOf(AppError);
					expect(failure).not.toBeInstanceOf(ConflictError);
				});
			} else {
				test("사용자 행이 없는 로그인 세션은 세션과 user null 을 돌려준다(orphan)", async () => {
					await write(subject, (tx) =>
						subject.repository.add(
							tx,
							sessionOf({
								tokenHash: tokenHashOf(1),
								userId: UserId.of(USER_UUID),
							}),
						),
					);
					const found = await subject.lookup.findWithUserByTokenHash(
						tokenHashOf(1),
					);
					expect(found?.session.userId?.value).toBe(USER_UUID);
					expect(found?.user).toBeNull();
				});
			}
		});

		describe("touchIfStale — last_seen_at <= now - interval AND expires_at > now", () => {
			const NOW = at(10 * HOUR_MS);
			const NEW_EXPIRES = at(10 * HOUR_MS + 7 * DAY_MS);

			const seed = async (over: { lastSeenAt: Date; expiresAt: Date }) => {
				const session = sessionOf({ tokenHash: tokenHashOf(1), ...over });
				await write(subject, (tx) => subject.repository.add(tx, session));
				return session;
			};
			/** 고정 `NOW`·`NEW_EXPIRES`·1시간 간격으로 갱신을 한 번 시도한다. */
			const touch = (id: SessionId): Promise<boolean> =>
				write(subject, (tx) =>
					subject.repository.touchIfStale(tx, id, NOW, NEW_EXPIRES, HOUR_MS),
				);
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
				expect(await touch(session.id)).toBe(true);
				const after = await reload();
				expect(after.lastSeenAt.getTime()).toBe(NOW.getTime());
				expect(after.expiresAt.getTime()).toBe(NEW_EXPIRES.getTime());
			});

			test("간격보다 1ms 모자라면 false 이고 값이 그대로다", async () => {
				const session = await seed({
					lastSeenAt: at(9 * HOUR_MS + 1),
					expiresAt: at(7 * DAY_MS),
				});
				expect(await touch(session.id)).toBe(false);
				const after = await reload();
				expect(after.lastSeenAt.getTime()).toBe(at(9 * HOUR_MS + 1).getTime());
				expect(after.expiresAt.getTime()).toBe(at(7 * DAY_MS).getTime());
			});

			test("만료 시각이 now 와 같으면 갱신하지 않는다 — 만료된 세션을 살리지 못한다", async () => {
				const session = await seed({
					lastSeenAt: at(0),
					expiresAt: NOW,
				});
				expect(await touch(session.id)).toBe(false);
				expect((await reload()).expiresAt.getTime()).toBe(NOW.getTime());
			});

			test("만료 1ms 전이면 갱신한다", async () => {
				const session = await seed({
					lastSeenAt: at(0),
					expiresAt: at(10 * HOUR_MS + 1),
				});
				expect(await touch(session.id)).toBe(true);
			});

			test("없는 세션은 오류가 아니라 false", async () => {
				expect(await touch(sessionOf().id)).toBe(false);
			});
		});

		describe("expireNow — expires_at > now 인 행만 expires_at·last_seen_at 을 now 로", () => {
			const NOW = at(10 * HOUR_MS);

			const seed = async (over: { lastSeenAt: Date; expiresAt: Date }) => {
				const session = sessionOf({ tokenHash: tokenHashOf(1), ...over });
				await write(subject, (tx) => subject.repository.add(tx, session));
				return session;
			};
			const expire = (id: SessionId, now: Date): Promise<boolean> =>
				write(subject, (tx) => subject.repository.expireNow(tx, id, now));
			const reload = async () => {
				const found = await subject.lookup.findWithUserByTokenHash(
					tokenHashOf(1),
				);
				if (found === null) throw new Error("세션이 있어야 한다");
				return found.session;
			};

			test("살아 있는 세션은 true 이고 만료·마지막 사용이 now 이며 행은 남는다", async () => {
				const session = await seed({
					lastSeenAt: at(HOUR_MS),
					expiresAt: at(7 * DAY_MS),
				});
				expect(await expire(session.id, NOW)).toBe(true);
				const after = await reload();
				expect(after.expiresAt.getTime()).toBe(NOW.getTime());
				expect(after.lastSeenAt.getTime()).toBe(NOW.getTime());
				expect(after.isExpired(NOW)).toBe(true);
			});

			test("이미 만료된 세션은 false 이고 값이 그대로다", async () => {
				const session = await seed({
					lastSeenAt: at(HOUR_MS),
					expiresAt: at(2 * HOUR_MS),
				});
				expect(await expire(session.id, NOW)).toBe(false);
				const after = await reload();
				expect(after.expiresAt.getTime()).toBe(at(2 * HOUR_MS).getTime());
				expect(after.lastSeenAt.getTime()).toBe(at(HOUR_MS).getTime());
			});

			test("만료 시각이 now 와 같으면 이미 만료라 false", async () => {
				const session = await seed({ lastSeenAt: at(0), expiresAt: NOW });
				expect(await expire(session.id, NOW)).toBe(false);
			});

			test("없는 세션은 오류가 아니라 false", async () => {
				expect(await expire(sessionOf().id, NOW)).toBe(false);
			});

			test("두 번 불러도 둘째는 false 이고 값은 첫째 그대로다", async () => {
				const session = await seed({
					lastSeenAt: at(HOUR_MS),
					expiresAt: at(7 * DAY_MS),
				});
				expect(await expire(session.id, NOW)).toBe(true);
				expect(await expire(session.id, at(11 * HOUR_MS))).toBe(false);
				expect((await reload()).expiresAt.getTime()).toBe(NOW.getTime());
			});

			test("갱신 경합 — 만료시킨 뒤 더 이른 now 의 touchIfStale 은 세션을 되살리지 못한다", async () => {
				const session = await seed({
					lastSeenAt: at(0),
					expiresAt: at(7 * DAY_MS),
				});
				expect(await expire(session.id, NOW)).toBe(true);
				const touched = await write(subject, (tx) =>
					subject.repository.touchIfStale(
						tx,
						session.id,
						new Date(NOW.getTime() - 1),
						at(10 * HOUR_MS + 7 * DAY_MS),
						HOUR_MS,
					),
				);
				expect(touched).toBe(false);
				expect((await reload()).expiresAt.getTime()).toBe(NOW.getTime());
			});
		});
	});
}
