// 리더 하나가 outbox 를 선점해 구독자에게 넘기고 발행완료로 마감한다. 이벤트 한 건마다 트랜잭션 하나다(D1).
import type { AdvisoryLeader, TxContext, UnitOfWork } from "@pf/db";
import {
	type AppError,
	type Clock,
	type EventTransport,
	type Faults,
	type IdGenerator,
	LeaseLostError,
	Result,
	type Uuid,
} from "@pf/kernel";
import type { ClaimedMessage } from "../../port/delivery.ts";
import type { EventsLog } from "../../port/events-log.ts";
import type { OutboxStore } from "../../port/outbox-store.ts";
import type { TraceRecorder } from "../../port/trace-recorder.ts";
import type { RetryPolicy } from "../../service/retry-policy.ts";
import {
	type BatchSettings,
	classified,
	recordFailure,
	releaseOrLog,
	runBatch,
} from "./delivery-batch.ts";

/** 장애 주입 지점 — testkit 의 `FAULT_POINTS` 와 같은 문자열이다(시험이 본다). */
export const OUTBOX_DISPATCHER_AFTER_CLAIM =
	"events.outbox_dispatcher.after_claim";

export type DispatchOutboxDeps = BatchSettings & {
	readonly uow: UnitOfWork;
	readonly clock: Clock;
	readonly ids: IdGenerator;
	readonly faults: Faults;
	readonly leader: Pick<AdvisoryLeader, "tryLead">;
	readonly store: OutboxStore;
	readonly transport: EventTransport<TxContext>;
	/** `transport` 에 등록한 구독자 수 — `dispatched` 단계에 남긴다. */
	readonly targets: number;
	readonly trace: TraceRecorder;
	readonly policy: RetryPolicy;
	readonly random: () => number;
	readonly log: EventsLog;
};

export class DispatchOutbox {
	readonly #deps: DispatchOutboxDeps;

	constructor(deps: DispatchOutboxDeps) {
		this.#deps = deps;
	}

	/** 한 배치를 전달한다. 선점이나 실패 기록이 안 되면 던진다. */
	async runOnce(stopping: () => boolean): Promise<{ delivered: number }> {
		const deps = this.#deps;
		const { uow, store, log, clock } = deps;
		if (!(await deps.leader.tryLead())) {
			return { delivered: 0 };
		}
		const token = deps.ids.next();
		const claimed = await uow.run(
			async (tx) =>
				Result.ok({
					messages: await store.claim(tx, {
						token,
						owner: deps.owner,
						limit: deps.batchSize,
						leaseSeconds: deps.leaseSeconds,
					}),
					leaseUntil: new Date(tx.now.getTime() + deps.leaseSeconds * 1000),
				}),
			{ name: "events.dispatch.claim" },
		);
		if (!claimed.ok) {
			throw claimed.error;
		}
		await deps.faults.hit(OUTBOX_DISPATCHER_AFTER_CLAIM);

		let delivered = 0;
		let unrecorded: AppError | undefined;
		await runBatch({
			...claimed.value,
			handlerTimeoutSeconds: deps.handlerTimeoutSeconds,
			clock,
			stopping,
			release: (ids) =>
				releaseOrLog(uow, log, (tx) => store.release(tx, ids, token)),
			process: async (message) => {
				const result = await this.#deliver(message, token);
				if (result.ok) {
					delivered += 1;
					return;
				}
				const failed = await recordFailure({
					...deps,
					message,
					error: result.error,
					mark: (tx, outcome) =>
						store.fail(tx, message.envelope.id, token, outcome),
				});
				// `??=` 의 우변에 두면 둘째 실패부터 기록이 불리지 않는다.
				unrecorded ??= failed;
			},
		});
		if (unrecorded !== undefined) {
			throw unrecorded;
		}
		return { delivered };
	}

	// 완료를 먼저 쓴다 — 임대를 잃었으면 저장 전에 멈추고, 단계 기록의 순서도 dispatched → received 가 된다(D1).
	#deliver(message: ClaimedMessage, token: Uuid) {
		const { uow, store, trace, transport, targets } = this.#deps;
		const { envelope } = message;
		return uow.run(
			(tx) =>
				classified(async () => {
					if (!(await store.markPublished(tx, envelope.id, token))) {
						return Result.err(new LeaseLostError());
					}
					await trace.record(tx, {
						traceId: envelope.traceId,
						ownerKey: envelope.ownerKey,
						step: "dispatched",
						detail: { targets },
					});
					await transport.publish([envelope], tx);
					return Result.ok(undefined);
				}),
			{
				name: "events.dispatch.deliver",
				timeoutMs: this.#deps.handlerTimeoutSeconds * 1000,
			},
		);
	}
}
