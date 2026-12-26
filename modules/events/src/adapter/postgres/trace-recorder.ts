// 흐름 단계 한 줄을 호출자의 트랜잭션에 더한다. 변경 신호(trace_changed)는 보내지 않는다(S4).
import type { TxContext } from "@pf/db";
import type { TraceEntry, TraceRecorder } from "../../port/trace-recorder.ts";
import { traceStep } from "./schema.ts";

export class PostgresTraceRecorder implements TraceRecorder {
	async record(tx: TxContext, entry: TraceEntry): Promise<void> {
		await tx.db.insert(traceStep).values({
			traceId: entry.traceId,
			step: entry.step,
			at: tx.now,
			detail: entry.detail,
			ownerKey: entry.ownerKey,
		});
	}
}
