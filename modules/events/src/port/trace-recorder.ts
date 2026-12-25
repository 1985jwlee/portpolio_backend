import type { TxContext } from "@pf/db";
import type { Uuid } from "@pf/kernel";

/** 단계마다 허용하는 `detail` 모양(F13 §3.8) — 본문·이름·행위자 키를 넣을 자리가 없다. */
type TraceDetail =
	| { readonly step: "written"; readonly detail: { aggregate: string } }
	| {
			readonly step: "outboxed";
			readonly detail: { type: string; seq: number };
	  }
	| { readonly step: "dispatched"; readonly detail: { targets: number } }
	| { readonly step: "received"; readonly detail: { consumer: string } }
	| {
			readonly step: "processed";
			readonly detail: { consumer: string; ms: number };
	  }
	| {
			readonly step: "retried";
			readonly detail: { consumer?: string; attempt: number; delayMs: number };
	  }
	| {
			readonly step: "failed";
			readonly detail: { consumer?: string; attempt: number; code: string };
	  }
	| {
			readonly step: "dead";
			readonly detail: { consumer?: string; attempts: number; code: string };
	  };

export type TraceEntry = TraceDetail & {
	readonly traceId: Uuid;
	readonly ownerKey: string | null;
};

export interface TraceRecorder {
	/** 그 단계를 일으키는 트랜잭션 안에서 한 줄을 더한다. */
	record(tx: TxContext, entry: TraceEntry): Promise<void>;
}
