// 디스패처와 inbox 러너가 함께 쓰는 배치 규칙 — 처리기 예외의 분류(D3), 시작하지 않은 행의 반납(D13), 실패 기록.
import { classifyDbError, type TxContext, type UnitOfWork } from "@pf/db";
import {
	AppError,
	type Clock,
	LeaseLostError,
	Result,
	TransientError,
	type Uuid,
} from "@pf/kernel";
import type { ClaimedMessage, FailOutcome } from "../../port/delivery.ts";
import type { EventsLog } from "../../port/events-log.ts";
import type { TraceRecorder } from "../../port/trace-recorder.ts";
import type { RetryPolicy } from "../../service/retry-policy.ts";

export type BatchSettings = {
	readonly owner: string;
	readonly leaseSeconds: number;
	readonly handlerTimeoutSeconds: number;
	readonly batchSize: number;
};

/**
 * 트랜잭션 콜백 안의 예외를 여기서 가른다 — UnitOfWork 는 던져진 오류를 거의 다 영구 오류로 바꿔 첫 실패에 `dead` 가 된다.
 * 일시 장애는 `TransientError` 로 던진다. UnitOfWork 가 같은 객체를 돌려주며 끝 모양을 `transient` 로 남긴다(Err 로 돌려주면 `domain_error`).
 * 그 밖의 `AppError` 는 Err 로 돌려준다. 드라이버 오류의 메시지·cause 에는 바인드 값이 있어 SQLSTATE 만 남긴다.
 */
export async function classified(
	work: () => Promise<Result<void, AppError>>,
): Promise<Result<void, AppError>> {
	try {
		return await work();
	} catch (error) {
		if (error instanceof TransientError) {
			throw error;
		}
		if (error instanceof AppError) {
			return Result.err(error);
		}
		const { sqlstate } = classifyDbError(error);
		throw new TransientError(
			sqlstate === undefined ? {} : { details: { sqlstate } },
		);
	}
}

/** `last_error` 열에 남기는 한 줄 — 오류 코드와 SQLSTATE 만 담는다. 로그의 `err.code` 에는 `error.code` 만 싣는다. */
function errorSummary(error: AppError): string {
	const { details } = error;
	const sqlstate =
		typeof details === "object" && details !== null && "sqlstate" in details
			? details.sqlstate
			: undefined;
	return typeof sqlstate === "string"
		? `${error.code}:${sqlstate}`
		: error.code;
}

export type Batch = {
	readonly messages: readonly ClaimedMessage[];
	/** 선점한 임대가 끝나는 시각. */
	readonly leaseUntil: Date;
	readonly handlerTimeoutSeconds: number;
	readonly clock: Clock;
	readonly stopping: () => boolean;
	readonly process: (message: ClaimedMessage) => Promise<void>;
	readonly release: (ids: readonly Uuid[]) => Promise<void>;
};

/** 행을 순서대로 처리한다. 멈춰야 하거나 남은 임대가 처리 제한보다 짧으면 남은 행을 반납하고 끝낸다. */
export async function runBatch(batch: Batch): Promise<void> {
	const { messages, leaseUntil, clock } = batch;
	const needed = batch.handlerTimeoutSeconds * 1000;
	for (const [index, message] of messages.entries()) {
		if (
			batch.stopping() ||
			leaseUntil.getTime() - clock.now().getTime() < needed
		) {
			await batch.release(messages.slice(index).map((m) => m.envelope.id));
			return;
		}
		await batch.process(message);
	}
}

/** 반납 — 실패하면 로그만 남긴다. 그 행은 임대 회수가 되돌린다. */
export async function releaseOrLog(
	uow: UnitOfWork,
	log: EventsLog,
	release: (tx: TxContext) => Promise<number>,
): Promise<void> {
	const result = await uow.run(async (tx) => Result.ok(await release(tx)), {
		name: "events.release",
	});
	if (!result.ok) {
		log.error("event release failed", {
			"err.code": result.error.code,
		});
	}
}

export type Failure = {
	readonly uow: UnitOfWork;
	readonly clock: Clock;
	readonly policy: RetryPolicy;
	readonly random: () => number;
	readonly trace: TraceRecorder;
	readonly log: EventsLog;
	readonly message: ClaimedMessage;
	readonly error: AppError;
	readonly consumer?: string;
	readonly mark: (tx: TxContext, outcome: FailOutcome) => Promise<boolean>;
};

/**
 * 처리 실패를 새 트랜잭션에 남긴다(재시도 예약 또는 `dead`). 임대를 잃었으면 아무것도 남기지 않는다.
 * 이 기록마저 실패하면 오류를 돌려준다 — 행은 임대 회수가 되돌리고, 작업은 실패로 세야 한다(D11).
 */
export async function recordFailure(
	failure: Failure,
): Promise<AppError | undefined> {
	const { error, message, trace, consumer } = failure;
	if (error instanceof LeaseLostError) {
		return undefined;
	}
	const { envelope, attempts } = message;
	const decision = failure.policy.decide(
		attempts,
		error.retryable,
		failure.random(),
	);
	const base = { traceId: envelope.traceId, ownerKey: envelope.ownerKey };
	const who = consumer === undefined ? {} : { consumer };
	const code = error.code;
	const result = await failure.uow.run(
		async (tx) => {
			const lastError = errorSummary(error);
			const marked = await failure.mark(
				tx,
				decision.kind === "dead"
					? { kind: "dead", lastError }
					: {
							kind: "retry",
							nextAt: new Date(tx.now.getTime() + decision.delayMs),
							lastError,
						},
			);
			if (!marked) {
				return Result.ok(false);
			}
			await trace.record(tx, {
				...base,
				step: "failed",
				detail: { ...who, attempt: attempts, code },
			});
			await trace.record(
				tx,
				decision.kind === "dead"
					? { ...base, step: "dead", detail: { ...who, attempts, code } }
					: {
							...base,
							step: "retried",
							detail: {
								...who,
								attempt: attempts,
								delayMs: decision.delayMs,
							},
						},
			);
			return Result.ok(true);
		},
		{ name: "events.record_failure" },
	);
	if (!result.ok) {
		failure.log.error("event failure not recorded", {
			event_id: envelope.id,
			event_type: envelope.type,
			"err.code": result.error.code,
		});
		return result.error;
	}
	if (result.value && decision.kind === "dead") {
		failure.log.error("event dead", {
			event_id: envelope.id,
			event_type: envelope.type,
			"err.code": error.code,
			...who,
		});
	}
	return undefined;
}
