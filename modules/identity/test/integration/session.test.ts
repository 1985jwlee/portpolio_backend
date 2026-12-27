// 세션 통합 시험(L3, S2-1·S2-2) — 실제 Postgres 위에서 PgSessionRepository 를 본다. CI integration 잡(postgres:18)이 정본이다.
// 이 파일이 보는 것: ① 인메모리와 같은 계약 스위트(FK 분기 포함) ② 원문 부재(덤프) ③ 1시간 경계·7일 슬라이딩 ④ 동시 두 갱신은 한 번만 ⑤ 오류에 해시가 실리지 않는다.
// 접속은 슈퍼유저다(다른 통합 시험과 같은 관례) — 운영 역할(pf_api_rw·pf_gateway_ro)의 권한 확인이 아니다.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
	createDbPool,
	type DbPool,
	PostgresUnitOfWork,
	runMigrations,
} from "@pf/db";
import {
	type AppError,
	ConflictError,
	PermanentError,
	Result,
	TransientError,
} from "@pf/kernel";
import { FakeClock, FakeIdGenerator, TestDb } from "@pf/testkit";
import { NodeTokenGenerator } from "../../src/adapter/crypto/node-token-generator";
import { Sha256TokenHasher } from "../../src/adapter/crypto/sha256-token-hasher";
import { PgSessionRepository } from "../../src/adapter/postgres/session-repository";
import { SessionId } from "../../src/domain/session-id";
import { TokenHash } from "../../src/domain/token-hash";
import type { UserAccount } from "../../src/domain/user-account";
import { UserId } from "../../src/domain/user-id";
import { SessionPolicy } from "../../src/service/session-policy";
import { captureAppError } from "../../src/usecase/capture-app-error";
import { IssueAnonymousSession } from "../../src/usecase/command/issue-anonymous-session";
import { TouchSession } from "../../src/usecase/command/touch-session";
import { DAY_MS, HOUR_MS, sessionOf, T0, userOf } from "../support/builders";
import { sessionStoreContract } from "../support/session-store-contract";
import { adminUrl, dumpSchema, ensureManagedRoles } from "./support";

const SETUP_TIMEOUT_MS = 60_000;
const TEST_TIMEOUT_MS = 30_000;
// 잠금 대기 폴링 상한 — UoW 의 lock_timeout(2,000ms)보다 짧아야 한다. 넘으면 겹침을 만들지 못한 것이다.
const LOCK_WAIT_LIMIT_MS = 1_000;
const LOCK_POLL_INTERVAL_MS = 10;
const IDENTITY_MIGRATIONS = fileURLToPath(
	new URL("../../migrations", import.meta.url),
);
const EVENTS_MIGRATIONS = fileURLToPath(
	new URL("../../../events/migrations", import.meta.url),
);
const GUESTBOOK_MIGRATIONS = fileURLToPath(
	new URL("../../../guestbook/migrations", import.meta.url),
);
const ROLES_JSON = new URL(
	"../../../../packages/db/roles.json",
	import.meta.url,
);

const clock = new FakeClock(T0);
const policy = Result.unwrapOrThrow(SessionPolicy.create(7));

let testDb: TestDb;
let pool: DbPool;
let admin: Bun.SQL;
let uow: PostgresUnitOfWork;
let repository: PgSessionRepository;

beforeAll(async () => {
	// TEST_DATABASE_URL 이 없으면 여기서 던져 파일 전체가 실패한다 — 건너뛰지 않는다.
	await ensureManagedRoles();
	testDb = new TestDb(adminUrl());
	await testDb.start();
	pool = createDbPool({ url: testDb.url() });
	admin = new Bun.SQL(testDb.url());
	// migration.test.ts 와 같은 모듈 집합·같은 권한 명세로 적용한다.
	const roles: unknown = JSON.parse(await Bun.file(ROLES_JSON).text());
	const migrated = await runMigrations(pool, {
		modules: [
			{ name: "events", folder: EVENTS_MIGRATIONS },
			{ name: "guestbook", folder: GUESTBOOK_MIGRATIONS },
			{ name: "identity", folder: IDENTITY_MIGRATIONS },
		],
		roles,
	});
	if (!migrated.ok) {
		throw migrated.error;
	}
	uow = new PostgresUnitOfWork(pool, clock);
	repository = new PgSessionRepository(pool.read);
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
	await admin?.close();
	await pool?.close(5_000);
	await testDb?.stop();
});

/** 시험 사이 상태를 비운다 — 두 표를 한 문장으로(FK 가 서로 걸려 있다). */
async function resetTables(): Promise<void> {
	await admin.unsafe(
		"truncate table identity.session, identity.user_account cascade",
	);
}

async function seedUser(user: UserAccount): Promise<void> {
	await admin`insert into identity.user_account (id, github_id, login, display_name, created_at, last_login_at) values (${user.id.value}, ${user.githubId.value}, ${user.login}, ${user.displayName.value}, ${user.createdAt}, ${user.lastLoginAt})`;
}

/** 쓰기 `add` 하나를 usecase 와 같은 모양(`uow.run` + `captureAppError`)으로 실행한다. */
function addInTx(session: ReturnType<typeof sessionOf>) {
	return uow.run((tx) => captureAppError(() => repository.add(tx, session)));
}

async function touchRow(
	id: string,
): Promise<{ lastSeenAt: Date; expiresAt: Date }> {
	const [row] =
		await admin`select last_seen_at, expires_at from identity.session where id = ${id}`;
	return {
		lastSeenAt: new Date(row?.last_seen_at),
		expiresAt: new Date(row?.expires_at),
	};
}

sessionStoreContract(
	"PgSessionRepository",
	async () => {
		await resetTables();
		return { repository, lookup: repository, seedUser, uow };
	},
	// Postgres 에는 session.user_id → user_account FK 가 있다.
	{ userForeignKey: true },
);

describe("세션 발급·갱신", () => {
	test(
		"S2-1 토큰 원문은 DB 와 덤프 어디에도 없다",
		async () => {
			await resetTables();
			const hasher = new Sha256TokenHasher();
			const issue = new IssueAnonymousSession({
				uow,
				repository,
				tokenGenerator: new NodeTokenGenerator(),
				tokenHasher: hasher,
				policy,
				clock,
				idGenerator: new FakeIdGenerator(),
				cookieName: "pf_session",
			});
			const issued = await issue.execute();
			if (!issued.ok) {
				throw issued.error;
			}
			const raw = issued.value.cookie.value.reveal();
			const dump = await dumpSchema(testDb.url(), "identity");

			// 본 검사 — 원문 문자열도, 원문 UTF-8 바이트의 16진 표기도 덤프에 없다.
			expect(dump).not.toContain(raw);
			expect(dump).not.toContain(Buffer.from(raw, "utf8").toString("hex"));
			// 대조군 — 저장된 해시의 16진 표기는 덤프에 있다(없으면 "원문 없음" 이 덤프가 비어서 통과한 것일 수 있다).
			const storedHash = hasher.hash(issued.value.cookie.value);
			expect(dump).toContain(Buffer.from(storedHash.toBytes()).toString("hex"));
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"S2-1 마지막 사용 후 1시간 미만이면 last_seen_at 이 바뀌지 않는다 — 1시간이 되면 바뀌고 만료는 now + 7일이다",
		async () => {
			await resetTables();
			const touch = new TouchSession({ uow, repository, policy, clock });
			const seeded = sessionOf();
			clock.set(T0);
			const added = await addInTx(seeded);
			if (!added.ok) {
				throw added.error;
			}

			// 간격 − 1ms: 갱신하지 않는다.
			clock.set(new Date(T0.getTime() + HOUR_MS - 1));
			expect(await touch.execute(undefined, { sessionId: seeded.id })).toEqual({
				ok: true,
				value: false,
			});
			const before = await touchRow(seeded.id.value);
			expect(before.lastSeenAt.getTime()).toBe(T0.getTime());
			expect(before.expiresAt.getTime()).toBe(seeded.expiresAt.getTime());

			// 정확히 간격: 갱신하고 만료를 now + 7일로 옮긴다.
			const touchedAt = new Date(T0.getTime() + HOUR_MS);
			clock.set(touchedAt);
			expect(await touch.execute(undefined, { sessionId: seeded.id })).toEqual({
				ok: true,
				value: true,
			});
			const after = await touchRow(seeded.id.value);
			expect(after.lastSeenAt.getTime()).toBe(touchedAt.getTime());
			expect(after.expiresAt.getTime()).toBe(touchedAt.getTime() + 7 * DAY_MS);
			clock.set(T0);
		},
		TEST_TIMEOUT_MS,
	);

	// S2-2 만료된 쿠키 → 새 익명 세션은 apps/api/test/integration/me.test.ts I3 과 가드 스위트가 가드한다.
});

describe("저장된 이름 읽기", () => {
	test(
		"보이지 않는 문자 규칙에 걸리는 저장된 이름도 세션 조회가 그대로 돌려준다",
		async () => {
			await resetTables();
			const user = userOf();
			await admin`insert into identity.user_account (id, github_id, login, display_name, created_at, last_login_at) values (${user.id.value}, ${user.githubId.value}, ${user.login}, ${"ab\u202Ecd"}, ${user.createdAt}, ${user.lastLoginAt})`;
			const seeded = sessionOf({ userId: user.id });
			const added = await addInTx(seeded);
			if (!added.ok) {
				throw added.error;
			}
			const found = await repository.findWithUserByTokenHash(seeded.tokenHash);
			expect(found?.user?.displayName.value).toBe("ab\u202Ecd");
		},
		TEST_TIMEOUT_MS,
	);
});

describe("동시 갱신", () => {
	test(
		"서로 다른 now 로 동시에 두 갱신을 시작해도 정확히 한 번만 갱신된다",
		async () => {
			await resetTables();
			const seeded = sessionOf();
			const added = await addInTx(seeded);
			if (!added.ok) {
				throw added.error;
			}
			const firstNow = new Date(T0.getTime() + 2 * HOUR_MS);
			const secondNow = new Date(firstNow.getTime() + 1);

			// 셋째 연결이 행 잠금을 쥔 채로 두 갱신을 시작시켜 둘이 확실히 겹치게 한다.
			const holder = await admin.reserve();
			let holding = true;
			try {
				await holder.unsafe("begin");
				await holder`select id from identity.session where id = ${seeded.id.value} for update`;
				const touchAt = (now: Date) =>
					uow.run((tx) =>
						captureAppError(() =>
							repository.touchIfStale(
								tx,
								seeded.id,
								now,
								policy.expiresAtFrom(now),
								policy.touchIntervalMs,
							),
						),
					);
				const first = touchAt(firstNow);
				const second = touchAt(secondNow);

				await waitUntilWaiting(2);
				await holder.unsafe("commit");
				holding = false;

				const results = await Promise.all([first, second]);
				const values = results.map((r) => (r.ok ? r.value : r.error));
				expect(values.filter((v) => v === true)).toHaveLength(1);
				expect(values.filter((v) => v === false)).toHaveLength(1);
				const winnerNow = values[0] === true ? firstNow : secondNow;
				expect((await touchRow(seeded.id.value)).lastSeenAt.getTime()).toBe(
					winnerNow.getTime(),
				);
			} finally {
				if (holding) {
					await holder.unsafe("rollback");
				}
				holder.release();
			}
		},
		TEST_TIMEOUT_MS,
	);
});

/** 잠금을 기다리는 백엔드가 `count` 개 이상이 될 때까지 짧은 간격으로 본다. 상한을 넘기면 던진다 — 건너뛰지 않는다. */
async function waitUntilWaiting(count: number): Promise<void> {
	const deadline = Date.now() + LOCK_WAIT_LIMIT_MS;
	for (;;) {
		const [row] =
			await admin`select count(distinct l.pid)::int as n from pg_locks l join pg_stat_activity a on a.pid = l.pid where not l.granted and a.datname = current_database()`;
		if (Number(row?.n) >= count) {
			return;
		}
		if (Date.now() > deadline) {
			throw new Error(
				`겹침을 만들지 못했다: ${LOCK_WAIT_LIMIT_MS}ms 안에 잠금 대기가 ${count}개가 되지 않았다(기계 부하 가능성 — lock_timeout 2,000ms 보다 먼저 실패시킨다)`,
			);
		}
		await Bun.sleep(LOCK_POLL_INTERVAL_MS);
	}
}

describe("오류에 해시가 실리지 않는다", () => {
	// 값이 서로 다른 바이트라 10진 나열("171,205,…")이 다른 숫자열과 우연히 겹치지 않는다.
	const hashBytes = Uint8Array.from(
		{ length: 32 },
		(_, i) => (i * 37 + 171) % 256,
	);
	const hash = Result.unwrapOrThrow(TokenHash.from(hashBytes));
	const hex = Buffer.from(hashBytes).toString("hex");
	const decimal = Array.from(hashBytes).join(",");

	/** 오류가 밖으로 내보일 수 있는 모든 표면의 문자열 — 메시지·details·cause·검사 출력·스택. */
	function surfaces(error: AppError): string[] {
		return [
			error.message,
			JSON.stringify(error.details) ?? "",
			error.cause === undefined ? "" : Bun.inspect(error.cause),
			Bun.inspect(error),
			String(error.stack),
		];
	}

	function expectNoHash(error: AppError): void {
		for (const text of surfaces(error)) {
			expect(text).not.toContain(hex);
			expect(text).not.toContain(decimal);
		}
	}

	test(
		"같은 해시를 다른 id 로 저장해 유일 제약(23505)을 어기면 ConflictError 이고 해시가 없다",
		async () => {
			await resetTables();
			const first = await addInTx(
				sessionOf({ id: SessionId.of(crypto.randomUUID()), tokenHash: hash }),
			);
			expect(first.ok).toBe(true);
			const second = await addInTx(
				sessionOf({ id: SessionId.of(crypto.randomUUID()), tokenHash: hash }),
			);
			if (second.ok) throw new Error("실패해야 한다");
			expect(second.error).toBeInstanceOf(ConflictError);
			expect(second.error.cause).toBeUndefined();
			expectNoHash(second.error);
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"없는 사용자 id 로 저장해 FK(23503)를 어기면 PermanentError 이고 해시가 없다",
		async () => {
			await resetTables();
			const result = await addInTx(
				sessionOf({
					tokenHash: hash,
					userId: UserId.of(crypto.randomUUID()),
				}),
			);
			if (result.ok) throw new Error("실패해야 한다");
			expect(result.error).toBeInstanceOf(PermanentError);
			expect(result.error).not.toBeInstanceOf(ConflictError);
			expect(result.error.cause).toBeUndefined();
			expectNoHash(result.error);
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"닿지 않는 주소에서 조회하면 TransientError 이고 해시가 없다(DB 불필요)",
		async () => {
			// 127.0.0.1:1 은 연결 거부다 — validation.test.ts 와 같은 관례.
			const deadPool = createDbPool({
				url: "postgres://postgres:unused@127.0.0.1:1/unused",
			});
			try {
				const failure = await new PgSessionRepository(deadPool.read)
					.findWithUserByTokenHash(hash)
					.then(
						() => null,
						(error: unknown) => error,
					);
				expect(failure).toBeInstanceOf(TransientError);
				if (!(failure instanceof TransientError)) return;
				expect(failure.cause).toBeUndefined();
				expectNoHash(failure);
			} finally {
				await deadPool.close(0);
			}
		},
		TEST_TIMEOUT_MS,
	);
});
