// `admin revoke-sessions` 를 실제 Postgres 에 끝까지 돌린다(L3) — 진짜 감사 기록기의 detail 검증과 풀 정리를 지나는 시험이다.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { createDbPool, runMigrations } from "@pf/db";
import { TestDb } from "@pf/testkit";
import { createCommands, runCli } from "../../src/cli/run-cli.ts";
import { adminUrl, ensureManagedRoles } from "./support.ts";

const TIMEOUT_MS = 60_000;
const USER_ID = "01900000-0000-7000-8000-0000000000aa";
const moduleMigrations = (name: string) =>
	fileURLToPath(
		new URL(`../../../../modules/${name}/migrations`, import.meta.url),
	);
const ROLES_JSON = new URL(
	"../../../../packages/db/roles.json",
	import.meta.url,
);

const MAIN = fileURLToPath(new URL("../../src/cli/main.ts", import.meta.url));

const db = new TestDb(adminUrl());
let sql: Bun.SQL;
let previousUrl: string | undefined;

beforeAll(async () => {
	await ensureManagedRoles();
	const roles: unknown = JSON.parse(await Bun.file(ROLES_JSON).text());
	await db.start();
	const pool = createDbPool({ url: db.url() });
	const migrated = await runMigrations(pool, {
		modules: ["events", "guestbook", "identity"].map((name) => ({
			name,
			folder: moduleMigrations(name),
		})),
		roles,
	});
	await pool.close(5_000);
	if (!migrated.ok) {
		throw migrated.error;
	}
	sql = new Bun.SQL(db.url());
	previousUrl = process.env.DATABASE_URL;
	process.env.DATABASE_URL = db.url();
}, TIMEOUT_MS);

afterAll(async () => {
	if (previousUrl === undefined) {
		delete process.env.DATABASE_URL;
	} else {
		process.env.DATABASE_URL = previousUrl;
	}
	await sql?.close();
	await db.stop();
});

async function cli(...argv: string[]) {
	const out: string[] = [];
	const err: string[] = [];
	const code = await runCli(
		["admin", "revoke-sessions", ...argv],
		createCommands(),
		(line) => out.push(line),
		(line) => err.push(line),
	);
	return { code, out: out.join("\n"), err: err.join("\n") };
}

// 만료 시각은 명령 프로세스의 시계로 쓰인다 — DB 의 now() 와 어긋날 수 있어 이쪽 시계로 센다.
const activeSessions = async () =>
	(
		await sql`select count(*)::int as n from identity.session where expires_at > ${new Date()}`
	)[0]?.n;

// 확인 문구 비교는 진입점을 띄워 표준 입력으로 넣어야 지나간다.
async function cliWithStdin(input: string) {
	const child = Bun.spawn(
		[process.execPath, MAIN, "admin", "revoke-sessions", "--all"],
		{
			env: { ...process.env },
			stdin: new TextEncoder().encode(input),
			stdout: "ignore",
			stderr: "ignore",
		},
	);
	return child.exited;
}

describe("admin revoke-sessions (Postgres)", () => {
	test(
		"dry-run 은 세기만 하고, 사용자 범위·전체 범위는 만료시키며 감사 행을 남긴다",
		async () => {
			await sql`insert into identity.user_account (id, github_id, login, display_name, created_at, last_login_at)
				values (${USER_ID}, 42, 'octo', '옥토캣', now(), now())`;
			for (const [fill, userId] of [
				[1, null],
				[2, USER_ID],
			] as const) {
				await sql`insert into identity.session (id, token_hash, user_id, created_at, last_seen_at, expires_at)
					values (${crypto.randomUUID()}, ${new Uint8Array(32).fill(fill)}, ${userId}, now(), now(), now() + interval '7 days')`;
			}

			const dry = await cli("--all", "--dry-run");
			expect(dry.code).toBe(0);
			expect(dry.out).toContain("2건");
			expect(await activeSessions()).toBe(2);

			const user = await cli("--user", USER_ID);
			expect(user.code).toBe(0);
			expect(user.out).toContain("1건");
			expect(await activeSessions()).toBe(1);

			const all = await cli("--all", "--yes");
			expect(all.code).toBe(0);
			expect(all.out).toContain("1건");
			expect(await activeSessions()).toBe(0);

			const audit = await sql`
				select category, action, actor_role, target_type, target_id, outcome, detail
				from events.audit_log order by at`;
			expect(audit).toHaveLength(2);
			expect(audit[0]).toMatchObject({
				category: "admin",
				action: "sessions_revoked",
				actor_role: "system",
				target_type: "user",
				target_id: USER_ID,
				outcome: "success",
				detail: { scope: "user", count: 1 },
			});
			expect(audit[1]).toMatchObject({
				target_type: null,
				target_id: null,
				detail: { scope: "all", count: 1 },
			});
		},
		TIMEOUT_MS,
	);

	test(
		"S2-6 --all 은 확인 문구를 그대로 입력했을 때만 폐기한다",
		async () => {
			await sql`insert into identity.session (id, token_hash, user_id, created_at, last_seen_at, expires_at)
				values (${crypto.randomUUID()}, ${new Uint8Array(32).fill(3)}, ${null}, now(), now(), now() + interval '7 days')`;

			for (const input of ["no\n", "", "revoke all!\n"]) {
				expect(await cliWithStdin(input)).toBe(1);
				expect(await activeSessions()).toBe(1);
			}

			expect(await cliWithStdin("revoke all\n")).toBe(0);
			expect(await activeSessions()).toBe(0);
		},
		TIMEOUT_MS,
	);
});
