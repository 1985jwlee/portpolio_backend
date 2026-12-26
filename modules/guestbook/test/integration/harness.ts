// 방명록 통합 시험의 공통 기반(L3) — events·guestbook·identity 마이그레이션을 적용한 시험 DB 와 실제 어댑터. 시험 파일이 아니다.
import { fileURLToPath } from "node:url";
import {
	createDbPool,
	PostgresUnitOfWork,
	runMigrations,
	type TxContext,
	type TxOutcome,
} from "@pf/db";
import type { OutboxEvent } from "@pf/events-contract";
import { type AuditWriter, type EventEnvelope, Result } from "@pf/kernel";
import { FakeClock, FakeIdGenerator, FaultInjector, TestDb } from "@pf/testkit";
import { sql } from "drizzle-orm";
import { PgEntryRepository } from "../../src/adapter/postgres/entry-repository";
import { PgEntryViewRepository } from "../../src/adapter/postgres/entry-view-repository";
import { PgGuestbookIdempotencyStore } from "../../src/adapter/postgres/idempotency-store";
import { PgWriteLockRepository } from "../../src/adapter/postgres/write-lock-repository";
import {
	GetWriteLockState,
	GuestbookProjector,
	ListEntries,
	PostEntry,
	SetWriteLock,
} from "../../src/index";

export const SETUP_TIMEOUT_MS = 60_000;
const MANAGED_ROLES = [
	"pf_migrator",
	"pf_api_rw",
	"pf_worker_rw",
	"pf_gateway_ro",
];

export const uuid = (n: number) =>
	`00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;

function adminUrl(): string {
	const url = process.env.TEST_DATABASE_URL;
	if (url === undefined || url === "") {
		throw new Error(
			"TEST_DATABASE_URL 이 없다 — 통합 시험은 슈퍼유저로 접속하는, 버려도 되는 Postgres 클러스터가 필요하다",
		);
	}
	return url;
}

async function ensureManagedRoles(): Promise<void> {
	const admin = new Bun.SQL(adminUrl());
	try {
		for (const role of MANAGED_ROLES) {
			const found = await admin`select 1 from pg_roles where rolname = ${role}`;
			if (found.length > 0) {
				continue;
			}
			try {
				await admin.unsafe(`create role "${role}" nologin`);
			} catch (error) {
				// 다른 시험 파일과의 생성 경합은 이미 있는 것으로 본다.
				const code = Reflect.get(Object(error), "errno");
				if (code !== "42710" && code !== "23505") {
					throw error;
				}
			}
		}
	} finally {
		await admin.close();
	}
}

const folder = (module: string) =>
	fileURLToPath(new URL(`../../../${module}/migrations`, import.meta.url));
const ROLES_JSON = new URL(
	"../../../../packages/db/roles.json",
	import.meta.url,
);

export async function startGuestbook() {
	await ensureManagedRoles();
	const testDb = new TestDb(adminUrl());
	await testDb.start();
	const pool = createDbPool({ url: testDb.url() });
	const admin = new Bun.SQL(testDb.url());
	const migrated = await runMigrations(pool, {
		modules: ["events", "guestbook", "identity"].map((name) => ({
			name,
			folder: folder(name),
		})),
		roles: JSON.parse(await Bun.file(ROLES_JSON).text()),
	});
	if (!migrated.ok) {
		throw migrated.error;
	}

	const clock = new FakeClock();
	const faults = new FaultInjector();
	const ids = new FakeIdGenerator();
	// 트랜잭션이 어떤 끝 모양으로 끝났는지 시험이 읽는다.
	const outcomes: TxOutcome[] = [];
	const uow = new PostgresUnitOfWork(pool, clock, {
		metrics: {
			retried() {},
			finished(_usecase, outcome) {
				outcomes.push(outcome);
			},
		},
	});
	const locks = new PgWriteLockRepository(pool.read);
	const views = new PgEntryViewRepository(pool.read);
	const store = new PgGuestbookIdempotencyStore(faults);
	const appended: OutboxEvent[] = [];
	// outbox·감사의 실제 어댑터는 events 모듈 것이라 여기서 임포트하지 않는다(B6).
	const audit: AuditWriter<TxContext> = {
		async record(tx, entry) {
			await tx.db.execute(
				sql`insert into events.audit_log (at, category, action, actor_role, outcome, trace_id, detail)
					values (${tx.now.toISOString()}, ${entry.category}, ${entry.action}, ${entry.actorRole}, ${entry.outcome}, ${entry.traceId}, ${JSON.stringify(entry.detail)}::text::jsonb)`,
			);
		},
	};

	return {
		clock,
		faults,
		uow,
		outcomes,
		admin,
		store,
		appended,
		postEntry: new PostEntry({
			locks,
			entries: new PgEntryRepository(),
			outbox: {
				async append(_tx, events) {
					appended.push(...events);
				},
			},
			ids,
		}),
		setWriteLock: new SetWriteLock({ uow, locks, audit }),
		writeLockState: new GetWriteLockState({ locks }),
		listEntries: new ListEntries({ views }),
		projector: new GuestbookProjector({ views }),
		async tx<T>(work: (tx: TxContext) => Promise<T>): Promise<T> {
			const result = await uow.run(async (tx) => Result.ok(await work(tx)));
			if (!result.ok) {
				throw result.error;
			}
			return result.value;
		},
		async query<T>(text: string): Promise<T[]> {
			return Array.from((await admin.unsafe(text)) as Iterable<T>);
		},
		async reset() {
			faults.clear();
			appended.length = 0;
			outcomes.length = 0;
			await admin.unsafe(
				"truncate table guestbook.entry, guestbook.request_key, guestbook.write_lock, guestbook_read.entry_view, events.audit_log",
			);
		},
		async close() {
			faults.clear();
			await admin.close();
			await pool.close(5_000);
			await testDb.stop();
		},
	};
}

export type Guestbook = Awaited<ReturnType<typeof startGuestbook>>;

/** n 번째 글의 `entry.posted` 봉투. */
export function posted(
	n: number,
	overrides: {
		readonly body?: string;
		readonly ownerKey?: string;
		readonly version?: number;
		readonly seq?: number;
	} = {},
): EventEnvelope {
	const createdAt = "2026-01-01T00:00:00.000Z";
	return {
		type: "entry.posted",
		version: overrides.version ?? 1,
		id: uuid(5000 + n),
		occurredAt: new Date(createdAt),
		payload: {
			entryId: uuid(n),
			displayName: "손님-0001",
			body: overrides.body ?? `글 ${n}`,
			authorKind: "anonymous",
			createdAt,
		},
		seq: overrides.seq ?? n,
		aggregate: { type: "entry", id: uuid(n), version: 1 },
		traceId: uuid(9),
		ownerKey: overrides.ownerKey ?? "session:s",
	};
}
