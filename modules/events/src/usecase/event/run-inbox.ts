// inbox 러너 — 선점한 메시지마다 한 트랜잭션에서 완료 갱신(토큰 조건)을 먼저 하고 핸들러 효과를 적용한다.
import type { TxContext, UnitOfWork } from "@pf/db";
import {
	type AppError,
	type Clock,
	type EventEnvelope,
	type EventHandler,
	type Faults,
	type IdGenerator,
	LeaseLostError,
	Result,
	type Uuid,
} from "@pf/kernel";
import type { ClaimedMessage } from "../../port/delivery.ts";
import type { EventsLog } from "../../port/events-log.ts";
import type { InboxStore } from "../../port/inbox-store.ts";
import type { TraceRecorder } from "../../port/trace-recorder.ts";
import type { RetryPolicy } from "../../service/retry-policy.ts";
import {
	type BatchSettings,
	classified,
	recordFailure,
	releaseOrLog,
	runBatch,
} from "./delivery-batch.ts";

export const MESSAGE_RUNNER_BEFORE_COMPLETE =
	"events.message_runner.before_complete";

export type RunInboxDeps = BatchSettings & {
	readonly uow: UnitOfWork;
	readonly clock: Clock;
	readonly ids: IdGenerator;
	readonly faults: Faults;
	readonly store: InboxStore;
	readonly handler: EventHandler<EventEnvelope, TxContext>;
	readonly trace: TraceRecorder;
	readonly policy: RetryPolicy;
	readonly random: () => number;
	readonly log: EventsLog;
};

export class RunInbox {
	readonly #deps: RunInboxDeps;

	constructor(deps: RunInboxDeps) {
		this.#deps = deps;
	}

	/** 한 배치를 처리한다. 선점이나 실패 기록이 안 되면 던진다. */
	async runOnce(stopping: () => boolean): Promise<{ processed: number }> {
		const deps = this.#deps;
		const { uow, store, log, clock } = deps;
		const { consumer } = deps.handler;
		const token = deps.ids.next();
		const claimed = await uow.run(
			async (tx) =>
				Result.ok({
					messages: await store.claim(tx, {
						consumer,
						token,
						owner: deps.owner,
						limit: deps.batchSize,
						leaseSeconds: deps.leaseSeconds,
					}),
					leaseUntil: new Date(tx.now.getTime() + deps.leaseSeconds * 1000),
				}),
			{ name: "events.inbox.claim" },
		);
		if (!claimed.ok) {
			throw claimed.error;
		}

		let processed = 0;
		let unrecorded: AppError | undefined;
		await runBatch({
			...claimed.value,
			handlerTimeoutSeconds: deps.handlerTimeoutSeconds,
			clock,
			stopping,
			release: (ids) =>
				releaseOrLog(uow, log, (tx) => store.release(tx, consumer, ids, token)),
			process: async (message) => {
				await deps.faults.hit(MESSAGE_RUNNER_BEFORE_COMPLETE);
				const result = await this.#handle(message, token);
				if (result.ok) {
					processed += 1;
					return;
				}
				const failed = await recordFailure({
					...deps,
					consumer,
					message,
					error: result.error,
					mark: (tx, outcome) =>
						store.fail(tx, consumer, message.envelope.id, token, outcome),
				});
				// `??=` 의 우변에 두면 둘째 실패부터 기록이 불리지 않는다.
				unrecorded ??= failed;
			},
		});
		if (unrecorded !== undefined) {
			throw unrecorded;
		}
		return { processed };
	}

	#handle(message: ClaimedMessage, token: Uuid) {
		const { uow, store, handler, trace, clock } = this.#deps;
		const { envelope } = message;
		const { consumer } = handler;
		const startedAt = clock.now().getTime();
		return uow.run(
			(tx) =>
				classified(async () => {
					if (!(await store.complete(tx, consumer, envelope.id, token))) {
						return Result.err(new LeaseLostError());
					}
					const handled = await handler.execute(tx, envelope);
					if (!handled.ok) {
						return handled;
					}
					await trace.record(tx, {
						traceId: envelope.traceId,
						ownerKey: envelope.ownerKey,
						step: "processed",
						detail: { consumer, ms: clock.now().getTime() - startedAt },
					});
					return Result.ok(undefined);
				}),
			{
				name: "events.inbox.handle",
				timeoutMs: this.#deps.handlerTimeoutSeconds * 1000,
			},
		);
	}
}
