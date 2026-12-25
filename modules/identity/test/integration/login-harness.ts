// 로그인 계열 통합 시험의 공통 기반(L3) — 시험 파일이 아니다(이름에 .test 없음). 실제 Postgres 에 두 모듈의 마이그레이션을 적용한다.
// 감사는 events 모듈의 어댑터를 임포트하지 않고(B6) 같은 표에 쓰는 시험용 기록기로 대신한다 — 행이 호출 tx 에 묶이는 성질만 같으면 된다.
import { fileURLToPath } from "node:url";
import {
	createDbPool,
	type DbPool,
	PostgresUnitOfWork,
	runMigrations,
	type TxContext,
} from "@pf/db";
import type { AuditEntry, AuditWriter } from "@pf/kernel";
import { FakeClock, TestDb } from "@pf/testkit";
import { sql } from "drizzle-orm";
import { T0 } from "../support/builders";
import { adminUrl, ensureManagedRoles } from "./support";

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

export const SETUP_TIMEOUT_MS = 60_000;

/** events.audit_log 에 호출 tx 로 한 행을 쓰는 시험용 감사 기록기. `afterRecord` 가 던지면 행이 들어간 직후 실패한다(롤백 증명). */
export class SqlAuditWriter implements AuditWriter<TxContext> {
	afterRecord: (() => Promise<void>) | null = null;

	async record(tx: TxContext, entry: AuditEntry): Promise<void> {
		await tx.db.execute(
			sql`insert into events.audit_log (at, category, action, actor_role, actor_key, target_type, target_id, outcome, reason_code, trace_id, detail)
				values (${tx.now}, ${entry.category}, ${entry.action}, ${entry.actorRole}, ${entry.actorKey ?? null}, ${entry.targetType ?? null}, ${entry.targetId ?? null}, ${entry.outcome}, ${entry.reasonCode ?? null}, ${entry.traceId}, ${JSON.stringify(entry.detail)}::text::jsonb)`,
		);
		await this.afterRecord?.();
	}
}

export type Harness = {
	readonly clock: FakeClock;
	readonly pool: DbPool;
	readonly admin: Bun.SQL;
	readonly uow: PostgresUnitOfWork;
	readonly audit: SqlAuditWriter;
	/** 시험 사이 상태를 비운다. */
	reset(): Promise<void>;
	close(): Promise<void>;
};

export async function startHarness(): Promise<Harness> {
	await ensureManagedRoles();
	const testDb = new TestDb(adminUrl());
	await testDb.start();
	const pool = createDbPool({ url: testDb.url() });
	const admin = new Bun.SQL(testDb.url());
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
	const clock = new FakeClock(T0);
	return {
		clock,
		pool,
		admin,
		uow: new PostgresUnitOfWork(pool, clock),
		audit: new SqlAuditWriter(),
		reset: async () => {
			await admin.unsafe(
				"truncate table identity.session, identity.user_account, identity.request_key, events.audit_log cascade",
			);
		},
		close: async () => {
			await admin.close();
			await pool.close(5_000);
			await testDb.stop();
		},
	};
}
