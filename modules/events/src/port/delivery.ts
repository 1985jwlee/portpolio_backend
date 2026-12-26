// outbox 와 inbox 저장소가 함께 쓰는 선점·실패·회수의 값.
import type { EventEnvelope, Instant, Uuid } from "@pf/kernel";

export type ClaimRequest = {
	readonly token: Uuid;
	readonly owner: string;
	readonly limit: number;
	readonly leaseSeconds: number;
};

export type ClaimedMessage = {
	readonly envelope: EventEnvelope;
	/** 이번 선점까지 센 시도 횟수. */
	readonly attempts: number;
};

/** `lastError` 에는 오류 코드와 SQLSTATE 만 담는다. */
export type FailOutcome =
	| {
			readonly kind: "retry";
			readonly nextAt: Instant;
			readonly lastError: string;
	  }
	| { readonly kind: "dead"; readonly lastError: string };

export type ReapRequest = {
	readonly maxAttempts: number;
	readonly limit: number;
};

export type ReapedMessage = {
	readonly id: Uuid;
	readonly type: string;
	readonly traceId: Uuid;
	readonly ownerKey: string | null;
	readonly attempts: number;
	readonly dead: boolean;
	/** inbox 행이면 소비자 이름. */
	readonly consumer?: string;
};
