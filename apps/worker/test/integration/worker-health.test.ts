// worker 의 /healthz 와 전달 파이프라인(L3) — 실제 Postgres 에서 `pf_worker_rw` 권한으로 띄운다.
// 앱 시험은 모듈 구현을 임포트하지 않으므로(B13) 행은 SQL 로 넣고 읽는다.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SecretString } from "@pf/config";
import { NoopFaults } from "@pf/infra";
import { TestDb } from "@pf/testkit";
import { WorkerRoot } from "../../src/compose/root.ts";
import { adminUrl, createWorkerLogin, migrateWorkerDb } from "./support.ts";

const START = Date.parse("2026-11-26T00:00:00.000Z");
let nowMs = START;

const db = new TestDb(adminUrl());
let sql: Bun.SQL;
let login: Awaited<ReturnType<typeof createWorkerLogin>>;
let root: WorkerRoot;
const logLines: string[] = [];

beforeAll(async () => {
	await db.start();
	await migrateWorkerDb(db.url());
	sql = new Bun.SQL(db.url());
	login = await createWorkerLogin(db.url());
	root = createRoot();
});

afterAll(async () => {
	await root.stop(5_000);
	await sql.close();
	await login.drop();
	await db.stop();
}, 30_000);

// 검사를 거치지 않고 설정을 바로 넘기므로, 시험은 임대를 줄여 정지 판정을 앞당길 수 있다.
function createRoot(
	leaseSeconds = 30,
	handlerTimeoutSeconds = 10,
	maxAttempts = 8,
): WorkerRoot {
	return new WorkerRoot({
		config: {
			APP_ENV: "test",
			LOG_LEVEL: "debug",
			DATABASE_URL: new SecretString(login.url),
			// 0 이면 운영체제가 빈 포트를 고른다.
			WORKER_PORT: 0,
			LEASE_SECONDS: leaseSeconds,
			HANDLER_TIMEOUT_SECONDS: handlerTimeoutSeconds,
			REAPER_INTERVAL_SECONDS: 1,
			RETRY_BASE_SECONDS: 1,
			RETRY_FACTOR: 2,
			RETRY_CAP_SECONDS: 300,
			MAX_ATTEMPTS: maxAttempts,
			CLAIM_BATCH_SIZE: 50,
		},
		clock: { now: () => new Date(nowMs) },
		ids: { next: () => crypto.randomUUID() },
		sink: { write: (line) => logLines.push(line) },
		faults: new NoopFaults(),
	});
}

const healthz = async (target: WorkerRoot = root) => {
	const response = await target.handle(new Request("http://localhost/healthz"));
	const body = (await response.json()) as {
		status: string;
		checks: Record<string, { status: string; detail?: string }>;
	};
	return { status: response.status, body };
};

async function insertPostedEvent(
	status: "new" | "dead" = "new",
): Promise<{ entryId: string }> {
	const entryId = crypto.randomUUID();
	const at = new Date(nowMs).toISOString();
	const payload = {
		entryId,
		displayName: "손님",
		body: "안녕",
		authorKind: "anonymous",
		createdAt: at,
	};
	await sql`insert into events.outbox_event
		(id, type, schema_version, occurred_at, aggregate_type, aggregate_id, aggregate_version,
		 trace_id, owner_key, payload, status, next_attempt_at, created_at)
		values (${crypto.randomUUID()}, 'entry.posted', 1, ${at}, 'entry', ${entryId}, 1,
		 ${crypto.randomUUID()}, 'anon:1', ${JSON.stringify(payload)}::text::jsonb, ${status}, ${at}, ${at})`;
	return { entryId };
}

async function inboxRow(
	entryId: string,
): Promise<{ status: string; last_error: string | null } | undefined> {
	const rows =
		await sql`select status, last_error from guestbook.inbox_message where aggregate_id = ${entryId}`;
	return rows[0];
}

/** 조건이 참이 될 때까지 실제 시계로 기다린다. 한도를 넘기면 그냥 돌아오고 판정은 뒤의 단언이 한다. */
async function waitUntil(condition: () => Promise<boolean>): Promise<void> {
	const deadline = performance.now() + 10_000;
	while (!(await condition()) && performance.now() < deadline) {
		await Bun.sleep(100);
	}
}

async function viewCount(entryId: string): Promise<number> {
	const rows =
		await sql`select count(*)::int as n from guestbook_read.entry_view where entry_id = ${entryId}`;
	return rows[0].n;
}

describe("worker 파이프라인과 /healthz", () => {
	// 리더 잠금 시험이 먼저다 — worker 를 띄우기 전에 다른 연결이 잠금을 쥐어야 한다.
	test("리더를 못 얻은 채 가장 오래된 행이 260초를 넘으면 503 이고, 잠금이 풀리면 처리한다", async () => {
		const holder = await sql.reserve();
		await holder`select pg_advisory_lock(hashtextextended('events.outbox_dispatcher', 0))`;
		const { entryId } = await insertPostedEvent();
		await root.start();
		try {
			// 매 시도가 처리 제한 10초를 다 쓰고 실패해도 정상 재시도는 207초(127 + 8×10) 안이다.
			nowMs = START + 207_000;
			expect((await healthz()).status).toBe(200);
			nowMs = START + 260_000;
			expect((await healthz()).status).toBe(200);
			nowMs = START + 261_000;
			const stale = await healthz();
			expect(stale.status).toBe(503);
			expect(stale.body.checks.backlog).toEqual({
				status: "fail",
				detail: "oldest 261s",
			});
			expect(await viewCount(entryId)).toBe(0);
		} finally {
			await holder`select pg_advisory_unlock_all()`;
			holder.release();
		}

		await waitUntil(async () => (await viewCount(entryId)) > 0);
		expect(await viewCount(entryId)).toBe(1);
		const after = await healthz();
		expect(after.status).toBe(200);
		expect(after.body.status).toBe("ok");
		const viaSocket = await fetch(`http://127.0.0.1:${root.port}/healthz`);
		expect(viaSocket.status).toBe(200);
	}, 30_000);

	test("프로젝터의 DB 오류는 dead 가 아니라 재시도이고, 원인이 풀리면 반영된다", async () => {
		let entryId: string;
		await sql`revoke insert on guestbook_read.entry_view from pf_worker_rw`;
		try {
			({ entryId } = await insertPostedEvent());
			await waitUntil(async () => !!(await inboxRow(entryId))?.last_error);
			expect(await inboxRow(entryId)).toEqual({
				status: "received",
				last_error: "unavailable:42501",
			});
		} finally {
			await sql`grant insert on guestbook_read.entry_view to pf_worker_rw`;
		}

		// 재시도 시각은 주입한 시계로 잰다 — 첫 백오프를 넘긴다.
		nowMs += 2_000;
		await waitUntil(async () => (await viewCount(entryId)) > 0);
		expect(await viewCount(entryId)).toBe(1);
	}, 30_000);

	test("inbox 처리가 1초를 넘으면 느린 트랜잭션을 경고한다", async () => {
		await sql`create function guestbook_read.slow_view() returns trigger language plpgsql
			as $$ begin perform pg_sleep(1.1); return new; end $$`;
		await sql`create trigger slow_view before insert on guestbook_read.entry_view
			for each row execute function guestbook_read.slow_view()`;
		try {
			// 앞 시험이 남긴 경고는 세지 않는다.
			const from = logLines.length;
			const { entryId } = await insertPostedEvent();
			const warned = () =>
				logLines
					.slice(from)
					.some(
						(line) =>
							line.includes("느린 트랜잭션") &&
							line.includes("events.inbox.handle"),
					);
			// 경고는 커밋 뒤에 남으므로 뷰 행이 아니라 로그를 기다린다.
			await waitUntil(async () => warned());
			expect(await viewCount(entryId)).toBe(1);
			expect(warned()).toBe(true);
		} finally {
			await sql`drop trigger slow_view on guestbook_read.entry_view`;
			await sql`drop function guestbook_read.slow_view()`;
		}
	}, 30_000);

	test("dead 가 있으면 200 이고 degraded 다", async () => {
		// 'new' 로 넣고 바꾸면 도는 디스패처가 먼저 발행할 수 있다.
		await insertPostedEvent("dead");
		const report = await healthz();
		expect(report.status).toBe(200);
		expect(report.body.status).toBe("degraded");
		expect(report.body.checks.dead?.status).toBe("fail");
	});

	test("작업이 계속 실패하면 503 이고 checks.jobs 가 fail 이다", async () => {
		// 임대 1초면 정지 기준이 3 × 주기 = 3초다.
		const stalling = createRoot(1, 0.5);
		// 문장 트리거는 잡을 행이 없어도 걸린다 — 실행기의 선점만 던지고 DB·밀림 확인은 그대로다.
		await sql`create function guestbook.fail_claim() returns trigger language plpgsql
			as $$ begin raise exception 'it'; end $$`;
		await sql`create trigger fail_claim before update on guestbook.inbox_message
			for each statement execute function guestbook.fail_claim()`;
		try {
			await stalling.start();
			await waitUntil(async () => (await healthz(stalling)).status === 503);
			const report = await healthz(stalling);
			expect(report.status).toBe(503);
			expect(report.body.checks.jobs?.status).toBe("fail");
			expect(report.body.checks.jobs?.detail).toContain("inbox-runner");
			expect(report.body.checks.db?.status).toBe("ok");
			expect(report.body.checks.backlog?.status).toBe("ok");
		} finally {
			await stalling.stop(5_000);
			await sql`drop trigger fail_claim on guestbook.inbox_message`;
			await sql`drop function guestbook.fail_claim()`;
		}
	}, 30_000);

	test("재시도 횟수를 늘리면 밀림 임계값도 늘어난다", async () => {
		// 대기 상한의 합 255초(1+2+…+128) + 처리 9×10초 + 여유 53초 = 398초.
		const patient = createRoot(30, 10, 9);
		const { entryId } = await insertPostedEvent();
		// 다음 시도를 멀리 두어, 재시도를 기다리는 행처럼 선점되지 않게 한다.
		await sql`update events.outbox_event set next_attempt_at = created_at + interval '1 day'
			where aggregate_id = ${entryId}`;
		const insertedAt = nowMs;
		try {
			await patient.start();
			nowMs = insertedAt + 398_000;
			expect((await healthz(patient)).body.checks.backlog).toEqual({
				status: "ok",
			});
			nowMs = insertedAt + 399_000;
			expect((await healthz(patient)).body.checks.backlog).toEqual({
				status: "fail",
				detail: "oldest 399s",
			});
		} finally {
			await patient.stop(5_000);
			await sql`delete from events.outbox_event where aggregate_id = ${entryId}`;
		}
	}, 30_000);

	test("풀을 닫으면 503 이다", async () => {
		await root.dbPool.pool.close(0);
		expect((await healthz()).status).toBe(503);
	});
});
