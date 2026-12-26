// outbox → 디스패처 → inbox → 프로젝터 배선. 조립 코드라 모듈의 어댑터를 임포트할 수 있다(B13).
import { createAdvisoryLeader, type DbPool, PostgresUnitOfWork } from "@pf/db";
import {
	DispatchOutbox,
	ReapLeases,
	ReceiveMessage,
	RetryPolicy,
	RunInbox,
} from "@pf/events";
import { PostgresBacklogReader } from "@pf/events/adapter/postgres/backlog-reader";
import { PostgresInboxStore } from "@pf/events/adapter/postgres/inbox-store";
import { PostgresOutboxStore } from "@pf/events/adapter/postgres/outbox-store";
import { PostgresTraceRecorder } from "@pf/events/adapter/postgres/trace-recorder";
import { GuestbookProjector } from "@pf/guestbook";
import { PgEntryViewRepository } from "@pf/guestbook/adapter/postgres/entry-view-repository";
import { JobLoopComponent, PostgresEventTransport } from "@pf/infra";
import type { Clock, Faults, IdGenerator } from "@pf/kernel";
import type { Logger } from "@pf/observability";
import type { WorkerConfig } from "../config.ts";

const DISPATCH_INTERVAL_MS = 1_000;
const RUN_INBOX_INTERVAL_MS = 1_000;
/** inbox 를 가진 모듈의 스키마. */
const INBOX_SCHEMA = "guestbook";

export type PipelineJob = {
	readonly job: JobLoopComponent;
	readonly intervalMs: number;
};

export type Pipeline = {
	readonly jobs: readonly PipelineJob[];
	readonly backlog: PostgresBacklogReader;
	/** 리더 잠금을 푼다 — 작업이 모두 끝난 뒤, 풀을 닫기 전에 부른다. */
	release(): Promise<void>;
};

export function composePipeline(input: {
	readonly config: WorkerConfig;
	readonly pool: DbPool;
	readonly clock: Clock;
	readonly ids: IdGenerator;
	readonly faults: Faults;
	readonly log: Logger;
}): Pipeline {
	const { config, pool, clock, ids, faults, log } = input;
	const uow = new PostgresUnitOfWork(pool, clock, { log });
	const trace = new PostgresTraceRecorder();
	const outbox = new PostgresOutboxStore();
	const inbox = new PostgresInboxStore(INBOX_SCHEMA);
	const projector = new GuestbookProjector({
		views: new PgEntryViewRepository(pool.read),
	});

	const transport = new PostgresEventTransport();
	const receiver = new ReceiveMessage({
		consumer: projector.consumer,
		types: projector.types,
		store: inbox,
		trace,
	});
	transport.subscribe(projector.consumer, receiver.receive);

	const leader = createAdvisoryLeader(pool, "events.outbox_dispatcher");
	const delivery = {
		uow,
		clock,
		ids,
		faults,
		trace,
		log,
		policy: new RetryPolicy({
			baseSeconds: config.RETRY_BASE_SECONDS,
			factor: config.RETRY_FACTOR,
			capSeconds: config.RETRY_CAP_SECONDS,
			maxAttempts: config.MAX_ATTEMPTS,
		}),
		random: Math.random,
		owner: `worker:${ids.next()}`,
		leaseSeconds: config.LEASE_SECONDS,
		handlerTimeoutSeconds: config.HANDLER_TIMEOUT_SECONDS,
		batchSize: config.CLAIM_BATCH_SIZE,
	};
	const dispatcher = new DispatchOutbox({
		...delivery,
		leader,
		store: outbox,
		transport,
		targets: 1,
	});
	const runner = new RunInbox({
		...delivery,
		store: inbox,
		handler: projector,
	});
	const reaper = new ReapLeases({
		uow,
		outbox,
		inboxes: [inbox],
		trace,
		maxAttempts: config.MAX_ATTEMPTS,
		log,
	});

	const loop = (
		name: string,
		intervalMs: number,
		run: (stopping: () => boolean) => Promise<void>,
	): PipelineJob => ({
		job: new JobLoopComponent({ name, intervalMs, run, log }),
		intervalMs,
	});
	const inboxRunner = loop(
		"inbox-runner",
		RUN_INBOX_INTERVAL_MS,
		async (stopping) => {
			await runner.runOnce(stopping);
		},
	);

	return {
		jobs: [
			loop("outbox-dispatcher", DISPATCH_INTERVAL_MS, async (stopping) => {
				const { delivered } = await dispatcher.runOnce(stopping);
				if (delivered > 0) {
					inboxRunner.job.wake();
				}
			}),
			inboxRunner,
			loop("lease-reaper", config.REAPER_INTERVAL_SECONDS * 1000, async () => {
				await reaper.runOnce();
			}),
		],
		backlog: new PostgresBacklogReader(pool.read, [INBOX_SCHEMA]),
		release: () => leader.release(),
	};
}
