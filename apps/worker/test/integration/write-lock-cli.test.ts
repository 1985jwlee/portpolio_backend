// `bun run worker admin write-lock`(L3) — 운영과 같은 진입점을 `pf_worker_rw` 권한으로 실행한다.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { TestDb } from "@pf/testkit";
import { adminUrl, createWorkerLogin, migrateWorkerDb } from "./support.ts";

const MAIN = fileURLToPath(new URL("../../src/cli/main.ts", import.meta.url));

const db = new TestDb(adminUrl());
let sql: Bun.SQL;
let login: Awaited<ReturnType<typeof createWorkerLogin>>;

beforeAll(async () => {
	await db.start();
	await migrateWorkerDb(db.url());
	sql = new Bun.SQL(db.url());
	login = await createWorkerLogin(db.url());
}, 60_000);

afterAll(async () => {
	await sql.close();
	await login.drop();
	await db.stop();
}, 30_000);

async function admin(...args: string[]) {
	const child = Bun.spawn([process.execPath, MAIN, "admin", ...args], {
		env: { ...process.env, DATABASE_URL: login.url },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [code, stdout, stderr] = await Promise.all([
		child.exited,
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
	]);
	return { code, stdout, stderr };
}

const lockRows = () =>
	sql`select locked, reason, version from guestbook.write_lock`;

describe("admin write-lock", () => {
	test("켜고 끄면 잠금 행과 감사 행이 남는다", async () => {
		const on = await admin("write-lock", "on", "--reason", "점검 중");
		expect(on.stderr).toBe("");
		expect(on.code).toBe(0);
		expect(on.stdout).toContain("켬 (버전 1");
		expect(await lockRows()).toEqual([
			{ locked: true, reason: "점검 중", version: 1 },
		]);

		const off = await admin("write-lock", "off");
		expect(off.code).toBe(0);
		expect(await lockRows()).toEqual([
			{ locked: false, reason: null, version: 2 },
		]);

		const audits =
			await sql`select actor_role from events.audit_log where action = 'write_lock_changed'`;
		expect(audits).toHaveLength(2);
	}, 30_000);

	test("off 에 --reason 을 주면 사용법 오류이고 아무것도 바꾸지 않는다", async () => {
		const before = await lockRows();
		const result = await admin("write-lock", "off", "--reason", "x");
		expect(result.code).toBe(2);
		expect(await lockRows()).toEqual(before);
	}, 30_000);
});
