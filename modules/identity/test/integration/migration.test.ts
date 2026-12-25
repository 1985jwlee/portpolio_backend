// identity DDL 적용 가드(L3) — identity 마이그레이션이 실제 Postgres 에서 적용되고, 다시 적용해도 아무것도 바뀌지 않으며,
// 유일·CHECK 제약이 실제로 선다는 것을 본다. CI integration 잡(postgres:18)이 정본이다.
// 행위 시험이 아니다 — SQL 과 schema.ts 의 열 대조는 하지 않는다(사람 대조, V5-b).
// events 선례(audit-writer.test.ts)처럼 events 마이그레이션도 함께 적용한다 — 권한 단계가 roles.json 의 events 스키마에 회수 문장을 낸다.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { createDbPool, type DbPool, runMigrations } from "@pf/db";
import { TestDb } from "@pf/testkit";
import { adminUrl, ensureManagedRoles, sqlState } from "./support.ts";

const SETUP_TIMEOUT_MS = 60_000;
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
const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";

let testDb: TestDb;
let pool: DbPool;
let reader: Bun.SQL;

// 실제 권한 명세(packages/db/roles.json)와 오늘의 db:migrate 와 같은 모듈 집합(이름순)을 그대로 쓴다.
async function applyMigrations(): Promise<void> {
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
}

async function identityHistoryCount(): Promise<number> {
	const [row] =
		await reader`select count(*)::int as n from pf_migrations."identity"`;
	return Number(row?.n);
}

/** 실패한 질의의 메시지. 오류 객체가 아니면 빈 문자열이라 단언이 실패한다. */
function messageOf(error: unknown): string {
	if (typeof error === "object" && error !== null && "message" in error) {
		return typeof error.message === "string" ? error.message : "";
	}
	return "";
}

beforeAll(async () => {
	// TEST_DATABASE_URL 이 없으면 여기서 던져 파일 전체가 실패한다 — 건너뛰지 않는다.
	await ensureManagedRoles();
	testDb = new TestDb(adminUrl());
	await testDb.start();
	pool = createDbPool({ url: testDb.url() });
	reader = new Bun.SQL(testDb.url());
	await applyMigrations();
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
	await reader?.close();
	await pool?.close(5_000);
	await testDb?.stop();
});

test("S2-1 DDL — 적용 결과: 표 셋과 인덱스가 생기고 이력 행은 저널 항목 수(2)다", async () => {
	const [tables] =
		await reader`select to_regclass('identity.user_account') is not null as user_account, to_regclass('identity.session') is not null as session, to_regclass('identity.request_key') is not null as request_key`;
	expect(tables).toEqual({
		user_account: true,
		session: true,
		request_key: true,
	});
	const [index] =
		await reader`select count(*)::int as n from pg_indexes where schemaname = 'identity' and indexname = 'session_expires_at_idx'`;
	expect(Number(index?.n)).toBe(1);
	expect(await identityHistoryCount()).toBe(2);
});

test("S2-1 DDL — 재적용해도 무변경이다: ok 이고 이력 행 수는 그대로 2", async () => {
	await applyMigrations();
	expect(await identityHistoryCount()).toBe(2);
});

test("S2-1 DDL — 유효한 행은 들어간다(대조): 아래 두 거부 시험이 무엇을 넣어도 거부로 초록인 것이 아님을 보인다", async () => {
	const hash = "a1".repeat(32);
	await reader`insert into identity.session (id, token_hash, created_at, last_seen_at, expires_at) values (gen_random_uuid(), decode(${hash}, 'hex'), now(), now(), now() + interval '7 days')`;
	await reader`insert into identity.request_key (actor_key, key, request_hash, status, created_at) values ('anon:valid', gen_random_uuid(), 'hash-valid', 'in_progress', now())`;
});

test("S2-1 DDL — token_hash 중복은 23505 · session_token_hash_unique 로 거부한다", async () => {
	const hash = "b2".repeat(32);
	await reader`insert into identity.session (id, token_hash, created_at, last_seen_at, expires_at) values (gen_random_uuid(), decode(${hash}, 'hex'), now(), now(), now() + interval '7 days')`;
	const failure =
		await reader`insert into identity.session (id, token_hash, created_at, last_seen_at, expires_at) values (gen_random_uuid(), decode(${hash}, 'hex'), now(), now(), now() + interval '7 days')`.then(
			() => null,
			(error: unknown) => error,
		);
	expect(sqlState(failure)).toBe(UNIQUE_VIOLATION);
	expect(messageOf(failure)).toContain("session_token_hash_unique");
});

test("S2-1 DDL — status 가 pending 이면 23514 · request_key_status_check 로 거부한다", async () => {
	const failure =
		await reader`insert into identity.request_key (actor_key, key, request_hash, status, created_at) values ('anon:pending', gen_random_uuid(), 'hash-pending', 'pending', now())`.then(
			() => null,
			(error: unknown) => error,
		);
	expect(sqlState(failure)).toBe(CHECK_VIOLATION);
	expect(messageOf(failure)).toContain("request_key_status_check");
});

test("TD-19 DDL — 표시 이름 40자는 들어가고 41자는 23514 · user_account_display_name_length_check 로 거부한다", async () => {
	// 앱 상한(DisplayName 20자)의 2배인 보조선이다(ADR-023). 한글로 채워 바이트가 아니라 글자 수로 세는 것도 함께 본다.
	const insert = (githubId: number, name: string) =>
		reader`insert into identity.user_account (id, github_id, login, display_name, created_at, last_login_at) values (gen_random_uuid(), ${githubId}, 'octocat', ${name}, now(), now())`;
	await insert(1, "가".repeat(40));
	const failure = await insert(2, "가".repeat(41)).then(
		() => null,
		(error: unknown) => error,
	);
	expect(sqlState(failure)).toBe(CHECK_VIOLATION);
	expect(messageOf(failure)).toContain(
		"user_account_display_name_length_check",
	);
});
