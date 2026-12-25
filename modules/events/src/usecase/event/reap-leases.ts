// 임대가 만료된 행을 되돌리거나 `dead` 로 보낸다 — 선점한 채 죽은 실행의 뒷정리다. `attempts` 는 되돌리지 않는다(D13).
import type { TxContext, UnitOfWork } from "@pf/db";
import { type AppError, Result } from "@pf/kernel";
import type { ReapedMessage, ReapRequest } from "../../port/delivery.ts";
import type { EventsLog } from "../../port/events-log.ts";
import type { InboxStore } from "../../port/inbox-store.ts";
import type { OutboxStore } from "../../port/outbox-store.ts";
import type { TraceRecorder } from "../../port/trace-recorder.ts";

const REAP_LIMIT = 200;
const LEASE_EXPIRED = "lease_expired";

export type ReapLeasesDeps = {
	readonly uow: UnitOfWork;
	readonly outbox: OutboxStore;
	readonly inboxes: readonly InboxStore[];
	readonly trace: TraceRecorder;
	readonly maxAttempts: number;
	readonly log: EventsLog;
};

export class ReapLeases {
	readonly #deps: ReapLeasesDeps;

	constructor(deps: ReapLeasesDeps) {
		this.#deps = deps;
	}

	/** 저장소마다 트랜잭션이 따로다 — 하나가 실패해도 나머지는 돈 뒤에 던진다. */
	async runOnce(): Promise<{ reaped: number }> {
		const { outbox, inboxes } = this.#deps;
		let reaped = 0;
		let failure: AppError | undefined;
		for (const store of [outbox, ...inboxes]) {
			const result = await this.#reap((tx, request) => store.reap(tx, request));
			if (result.ok) {
				reaped += result.value;
			} else {
				failure ??= result.error;
			}
		}
		if (failure !== undefined) {
			throw failure;
		}
		return { reaped };
	}

	async #reap(
		reap: (tx: TxContext, request: ReapRequest) => Promise<ReapedMessage[]>,
	) {
		const { uow, trace, maxAttempts, log } = this.#deps;
		const result = await uow.run(
			async (tx) => {
				const rows = await reap(tx, { maxAttempts, limit: REAP_LIMIT });
				for (const row of rows) {
					const base = { traceId: row.traceId, ownerKey: row.ownerKey };
					const who =
						row.consumer === undefined ? {} : { consumer: row.consumer };
					await trace.record(
						tx,
						row.dead
							? {
									...base,
									step: "dead",
									detail: {
										...who,
										attempts: row.attempts,
										code: LEASE_EXPIRED,
									},
								}
							: {
									...base,
									step: "retried",
									detail: { ...who, attempt: row.attempts, delayMs: 0 },
								},
					);
				}
				return Result.ok(rows);
			},
			{ name: "events.reap" },
		);
		// 여기서 남기지 않는다 — 던진 오류를 작업 루프가 상태가 바뀔 때만 남긴다. 주기마다 같은 줄이 쌓이지 않게.
		if (!result.ok) {
			return result;
		}
		for (const row of result.value.filter((r) => r.dead)) {
			log.error("event dead", {
				event_id: row.id,
				event_type: row.type,
				"err.code": LEASE_EXPIRED,
			});
		}
		return Result.ok(result.value.length);
	}
}
