import type {
	IdempotencyKeyReuseError,
	RequestInProgressError,
} from "../errors.ts";
import type { Result } from "../result.ts";

/**
 * 멱등 키 하나의 범위. 행위자가 다르면 같은 키라도 다른 요청이다.
 * `requestHash` 는 호출자가 정규화한 요청으로부터 계산해 넘긴다 — 포트는 해시를 만들지 않는다.
 */
export type IdempotencyScope = {
	readonly actorKey: string;
	readonly key: string;
	readonly requestHash: string;
};

/** 완료된 요청의 응답. 재생할 때 이 값을 그대로 돌려준다. */
export type StoredResponse = {
	readonly status: number;
	readonly body: Readonly<Record<string, unknown>>;
};

/**
 * 선점 결과. `claimed` 면 본문을 실행한다. `replay` 면 본문을 부르지 않고 저장된 응답을 돌려준다.
 */
export type ClaimOutcome =
	| { readonly kind: "claimed" }
	| { readonly kind: "replay"; readonly response: StoredResponse };

/**
 * 멱등 저장소 포트. `claim` 과 `complete` 는 같은 `tx` 안에서 불린다.
 * 시각은 포트가 받지 않는다 — 구현이 `tx` 가 가진 시각을 쓴다(`AuditWriter<Tx>` 와 같은 모양).
 * 구현은 이 패키지 밖에 둔다.
 */
export interface IdempotencyStore<Tx> {
	/**
	 * 키를 선점한다. 키가 다른 요청에 묶였으면 `IdempotencyKeyReuseError`(422),
	 * 아직 끝나지 않은 같은 요청이면 `RequestInProgressError`(409)를 Err 로 돌려준다.
	 */
	claim(
		tx: Tx,
		scope: IdempotencyScope,
	): Promise<
		Result<ClaimOutcome, IdempotencyKeyReuseError | RequestInProgressError>
	>;

	/** 본문이 성공했을 때 응답을 남긴다. */
	complete(
		tx: Tx,
		scope: IdempotencyScope,
		response: StoredResponse,
	): Promise<void>;
}
