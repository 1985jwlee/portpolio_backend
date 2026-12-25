// 전달 시험의 공통 기반(L3) — events·guestbook·identity 마이그레이션을 적용한 시험 DB 와 실제 저장소. 시험 파일이 아니다.
import { fileURLToPath } from "node:url";
import {
	createDbPool,
	type DbPool,
	PostgresUnitOfWork,
	runMigrations,
	type TxContext,
} from "@pf/db";
import type { OutboxEvent } from "@pf/events-contract";
import { type EventEnvelope, type EventHandler, Result } from "@pf/kernel";
import {
	FakeClock,
	FakeIdGenerator,
	FaultInjector,
	InMemoryEventTransport,
	TestDb,
} from "@pf/testkit";
import { PostgresInboxStore } from "../../src/adapter/postgres/inbox-store";
import { PostgresOutboxStore } from "../../src/adapter/postgres/outbox-store";
import { PostgresOutboxWriter } from "../../src/adapter/postgres/outbox-writer";
import { PostgresTraceRecorder } from "../../src/adapter/postgres/trace-recorder";
import {
	DispatchOutbox,
	ReapLeases,
	ReceiveMessage,
	RetryPolicy,
	RunInbox,
} from "../../src/index";
import { adminUrl, ensureManagedRoles } from "./support";

export const SETUP_TIMEOUT_MS = 60_000;
export const CONSUMER = "guestbook-projector";
export const LEASE_SECONDS = 30;
export const MAX_ATTEMPTS = 8;
const TYPE = "entry.posted";

const folder = (module: string) =>
	fileURLToPath(new URL(`../../../${module}/migrations`, import.meta.url));
const ROLES_JSON = new URL(
	"../../../../packages/db/roles.json",
	import.meta.url,
);

export const uuid = (n: number) =>
	`00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;

export async function startPipeline() {
	await ensureManagedRoles();
	const testDb = new TestDb(adminUrl());
	await testDb.start();
	const pool: DbPool = createDbPool({ url: testDb.url() });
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
	const uow = new PostgresUnitOfWork(pool, clock);
	const trace = new PostgresTraceRecorder();
	const writer = new PostgresOutboxWriter(faults, trace);
	const outbox = new PostgresOutboxStore();
	const inbox = new PostgresInboxStore("guestbook");
	const errors: string[] = [];
	const errorFields: unknown[] = [];
	const log = {
		error: (msg: string, fields?: unknown) => {
			errors.push(msg);
			errorFields.push(fields);
		},
	};
	const policy = new RetryPolicy({
		baseSeconds: 1,
		factor: 2,
		capSeconds: 300,
		maxAttempts: MAX_ATTEMPTS,
	});
	const settings = {
		uow,
		clock,
		ids,
		faults,
		trace,
		policy,
		// 지연 0 — 재시도 행을 시계를 옮기지 않고 다시 선점한다.
		random: () => 0,
		log,
		owner: "test",
		leaseSeconds: LEASE_SECONDS,
		handlerTimeoutSeconds: 10,
		batchSize: 50,
	};
	const transport = new InMemoryEventTransport<TxContext>();
	const receiver = new ReceiveMessage({
		consumer: CONSUMER,
		types: new Set([TYPE]),
		store: inbox,
		trace,
	});
	transport.subscribe(CONSUMER, receiver.receive);

	const event = (n: number, aggregate = n): OutboxEvent => ({
		eventId: uuid(n),
		type: TYPE,
		schemaVersion: 1,
		occurredAt: clock.now(),
		aggregateId: uuid(1000 + aggregate),
		aggregateVersion: 1,
		aggregateType: "entry",
		payload: { n },
	});

	return {
		clock,
		faults,
		ids,
		uow,
		pool,
		admin,
		url: testDb.url(),
		trace,
		writer,
		outbox,
		inbox,
		transport,
		receiver,
		errors,
		errorFields,
		settings,
		event,
		/** 명령이 하듯 한 트랜잭션에서 이벤트를 남긴다. */
		async append(...events: OutboxEvent[]) {
			const result = await uow.run(async (tx) => {
				await writer.append(tx, events, {
					traceId: uuid(9),
					ownerKey: "session:s",
				});
				return Result.ok(undefined);
			});
			if (!result.ok) {
				throw result.error;
			}
		},
		async tx<T>(work: (tx: TxContext) => Promise<T>): Promise<T> {
			const result = await uow.run(async (tx) => Result.ok(await work(tx)));
			if (!result.ok) {
				throw result.error;
			}
			return result.value;
		},
		dispatcher(leader = async () => true) {
			return new DispatchOutbox({
				...settings,
				leader: { tryLead: leader },
				store: outbox,
				transport,
				targets: 1,
			});
		},
		runner(
			execute: EventHandler<EventEnvelope, TxContext>["execute"] = async () =>
				Result.ok(undefined),
		) {
			return new RunInbox({
				...settings,
				store: inbox,
				handler: { consumer: CONSUMER, execute },
			});
		},
		reaper() {
			return new ReapLeases({
				uow,
				outbox,
				inboxes: [inbox],
				trace,
				maxAttempts: MAX_ATTEMPTS,
				log,
			});
		},
		async rows(table: "events.outbox_event" | "guestbook.inbox_message") {
			const found = await admin.unsafe(
				`select status, attempts, last_error from ${table} order by seq`,
			);
			return Array.from(
				found as Iterable<{
					status: string;
					attempts: number;
					last_error: string | null;
				}>,
			);
		},
		async reset() {
			faults.clear();
			errors.length = 0;
			errorFields.length = 0;
			await admin.unsafe(
				"truncate table events.outbox_event, events.trace_step, guestbook.inbox_message restart identity",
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

export type Pipeline = Awaited<ReturnType<typeof startPipeline>>;
