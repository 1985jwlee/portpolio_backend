// 세션 폐기 통합 시험(L3, S2-6) — 실제 Postgres 에서 usecase 와 저장소를 함께 본다. 범위·경계 조건은 저장소 계약 스위트가 맡는다.
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import type { TxContext, UnitOfWork } from "@pf/db";
import { type AppError, Result, TransientError } from "@pf/kernel";
import { FakeIdGenerator } from "@pf/testkit";
import { NodeTokenGenerator } from "../../src/adapter/crypto/node-token-generator";
import { Sha256TokenHasher } from "../../src/adapter/crypto/sha256-token-hasher";
import { PgSessionRepository } from "../../src/adapter/postgres/session-repository";
import type { RevokeScope } from "../../src/domain/session";
import { SessionId } from "../../src/domain/session-id";
import { UserId } from "../../src/domain/user-id";
import { SessionPolicy } from "../../src/service/session-policy";
import { captureAppError } from "../../src/usecase/capture-app-error";
import { IssueAnonymousSession } from "../../src/usecase/command/issue-anonymous-session";
import { RevokeSessions } from "../../src/usecase/command/revoke-sessions";
import { ResolveSession } from "../../src/usecase/query/resolve-session";
import { rawTokenOf, sessionOf, USER_UUID } from "../support/builders";
import { type Harness, SETUP_TIMEOUT_MS, startHarness } from "./login-harness";

const TEST_TIMEOUT_MS = 30_000;
const TRACE = "00000000-0000-7000-8000-000000000001";
const OTHER_USER = "01900000-0000-7000-8000-0000000000bb";
const SESSION_IDS = [
	"01900000-0000-7000-8000-000000000101",
	"01900000-0000-7000-8000-000000000102",
] as const;

const policy = Result.unwrapOrThrow(SessionPolicy.create(7));
const hasher = new Sha256TokenHasher();

let harness: Harness;
let repository: PgSessionRepository;

beforeAll(async () => {
	harness = await startHarness();
	repository = new PgSessionRepository(harness.pool.read);
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
	await harness?.close();
});

beforeEach(async () => {
	harness.audit.afterRecord = null;
	await harness.reset();
});

const revoke = (scope: RevokeScope, over: { dryRun?: boolean } = {}) =>
	new RevokeSessions({
		uow: harness.uow,
		sessions: repository,
		audit: harness.audit,
	}).execute(undefined, {
		scope,
		dryRun: over.dryRun ?? false,
		traceId: TRACE,
	});

const countOf = async (result: ReturnType<typeof revoke>) =>
	Result.unwrapOrThrow(await result).count;

/** 사용자와 그 로그인 세션 하나를 심는다. 쿠키 원문은 `seed` 글자를 반복한 값이다. */
async function seedLoggedIn(
	userId: string,
	githubId: number,
	sessionId: string,
	seed: string,
): Promise<string> {
	const now = harness.clock.now();
	const raw = rawTokenOf(seed);
	await harness.admin`insert into identity.user_account (id, github_id, login, display_name, created_at, last_login_at)
		values (${userId}, ${githubId}, ${seed}, '옥토캣', ${now}, ${now})`;
	const added = await harness.uow.run((tx) =>
		captureAppError(() =>
			repository.add(
				tx,
				sessionOf({
					id: SessionId.of(sessionId),
					userId: UserId.of(userId),
					tokenHash: hasher.hash(raw),
				}),
			),
		),
	);
	Result.unwrapOrThrow(added);
	return raw.reveal();
}

const seedTwoUsers = async () => {
	await seedLoggedIn(USER_UUID, 42, SESSION_IDS[0], "a");
	await seedLoggedIn(OTHER_USER, 43, SESSION_IDS[1], "b");
};

const sessionRows = () =>
	harness.admin`select id, user_id, last_seen_at, expires_at from identity.session order by id`;

const auditRows = () =>
	harness.admin`select category, action, actor_role, actor_key, target_type, target_id, outcome, detail from events.audit_log`;

describe("세션 폐기", () => {
	test(
		"AC-022 폐기 뒤 기존 쿠키는 새 익명 세션으로 바뀐다",
		async () => {
			const raw = await seedLoggedIn(USER_UUID, 42, SESSION_IDS[0], "a");
			// 가드가 쿠키를 해석하는 것과 같은 usecase 다.
			const resolve = new ResolveSession({
				lookup: repository,
				tokenHasher: hasher,
				policy,
				clock: harness.clock,
			});
			const outcomeOf = async () =>
				Result.unwrapOrThrow(
					await resolve.execute(undefined, { rawToken: raw }),
				).result;
			expect(await outcomeOf()).toBe("hit");

			expect(await countOf(revoke({ kind: "all" }))).toBe(1);

			expect(await outcomeOf()).toBe("expired");
			const issued = Result.unwrapOrThrow(
				await new IssueAnonymousSession({
					uow: harness.uow,
					repository,
					tokenGenerator: new NodeTokenGenerator(),
					tokenHasher: hasher,
					policy,
					clock: harness.clock,
					idGenerator: new FakeIdGenerator(),
					cookieName: "sid",
				}).execute(),
			);
			expect(issued.session.id.value).not.toBe(SESSION_IDS[0]);
			expect(issued.session.userId).toBeNull();
			expect(await auditRows()).toEqual([
				{
					category: "admin",
					action: "sessions_revoked",
					actor_role: "system",
					actor_key: null,
					target_type: null,
					target_id: null,
					outcome: "success",
					detail: { scope: "all", count: 1 },
				},
			]);
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"S2-6 --dry-run 은 아무것도 바꾸지 않는다",
		async () => {
			await seedTwoUsers();
			const before = await sessionRows();
			expect(await countOf(revoke({ kind: "all" }, { dryRun: true }))).toBe(2);
			expect(await sessionRows()).toEqual(before);
			expect(await auditRows()).toHaveLength(0);
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"S2-6 같은 범위를 다시 폐기해도 결과가 같다",
		async () => {
			await seedTwoUsers();
			expect(await countOf(revoke({ kind: "all" }))).toBe(2);
			const after = await sessionRows();
			harness.clock.advance(60_000);
			expect(await countOf(revoke({ kind: "all" }))).toBe(0);
			expect(await sessionRows()).toEqual(after);
			// 0건도 기록한다.
			expect(await auditRows()).toHaveLength(2);
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"S2-6 롤백되면 감사 행도 남지 않는다",
		async () => {
			await seedTwoUsers();
			const before = await sessionRows();
			harness.audit.afterRecord = async () => {
				throw new TransientError({ message: "감사 뒤 실패" });
			};
			const result = await revoke({ kind: "all" });
			expect(result.ok).toBe(false);
			expect(await sessionRows()).toEqual(before);
			expect(await auditRows()).toHaveLength(0);
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"S2-6 사용자 범위는 다른 사용자의 세션을 남기고 감사 대상에 사용자를 적는다",
		async () => {
			await seedTwoUsers();
			expect(await countOf(revoke({ kind: "user", userId: USER_UUID }))).toBe(
				1,
			);
			const now = harness.clock.now().getTime();
			expect(
				(await sessionRows()).map(
					(row: { expires_at: Date }) => row.expires_at.getTime() > now,
				),
			).toEqual([false, true]);
			expect((await auditRows())[0]).toMatchObject({
				target_type: "user",
				target_id: USER_UUID,
				detail: { scope: "user", count: 1 },
			});
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"S2-6 문장 제한을 60초로 넘긴다",
		async () => {
			const timeouts: (number | undefined)[] = [];
			const uow: UnitOfWork = {
				run: <T, E extends AppError>(
					fn: (tx: TxContext) => Promise<Result<T, E>>,
					opts?: Parameters<UnitOfWork["run"]>[1],
				) => {
					timeouts.push(opts?.timeoutMs);
					return harness.uow.run(fn, opts);
				},
			};
			await new RevokeSessions({
				uow,
				sessions: repository,
				audit: harness.audit,
			}).execute(undefined, {
				scope: { kind: "all" },
				dryRun: false,
				traceId: TRACE,
			});
			expect(timeouts).toEqual([60_000]);
		},
		TEST_TIMEOUT_MS,
	);
});
