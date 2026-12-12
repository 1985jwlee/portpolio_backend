// 멱등 데코레이터 — "선점 → 본문 → 완료"를 한 트랜잭션으로 묶고 재생과 거절을 가른다.
// 해시 계산과 HTTP 헤더는 다루지 않는다(호출자 몫). kernel 은 아무것도 임포트하지 않으므로 tx 는 구조 타입으로 받는다.
import type { AppError } from "./errors.ts";
import type {
	IdempotencyScope,
	IdempotencyStore,
	StoredResponse,
} from "./ports/idempotency-store.ts";
import { Result } from "./result.ts";

/**
 * 트랜잭션 실행기. `@pf/db` 의 `UnitOfWork` 가 이 모양을 구조적으로 만족한다.
 * Err 를 돌려주면 롤백한다. 던져진 예외를 Err 로 바꾸는 일은 실행기 구현 몫이다.
 * `opts.name` 은 지표 레이블이다(`UnitOfWork` 의 `TxOptions.name` 과 같은 취지).
 */
export interface TransactionRunner<Tx> {
	run<T, E extends AppError>(
		fn: (tx: Tx) => Promise<Result<T, E>>,
		opts?: { readonly name?: string },
	): Promise<Result<T, E | AppError>>;
}

/** 데코레이터의 결과. `replayed` 면 본문을 부르지 않고 저장된 응답을 돌려준 것이다. */
export type IdempotentOutcome<R> =
	| {
			readonly replayed: false;
			readonly value: R;
			readonly response: StoredResponse;
	  }
	| { readonly replayed: true; readonly response: StoredResponse };

/**
 * 멱등 실행 한 번을 감싼다. `handle` 한 번이 실행기를 한 번만 부른다 — 중첩 트랜잭션은 실행기가 거부한다.
 */
export class Idempotent<Tx, Ctx, In, R> {
	readonly #runner: TransactionRunner<Tx>;
	readonly #store: IdempotencyStore<Tx>;
	readonly #body: (tx: Tx, ctx: Ctx, input: In) => Promise<Result<R, AppError>>;
	readonly #encode: (value: R) => StoredResponse;
	readonly #name: string;

	constructor(deps: {
		readonly runner: TransactionRunner<Tx>;
		readonly store: IdempotencyStore<Tx>;
		readonly body: (
			tx: Tx,
			ctx: Ctx,
			input: In,
		) => Promise<Result<R, AppError>>;
		readonly encode: (value: R) => StoredResponse;
		// 지표 레이블이다. 코드 상수만 넣는다. 빠뜨리면 지표가 조용히 unnamed 가 되므로 필수다.
		readonly name: string;
	}) {
		this.#runner = deps.runner;
		this.#store = deps.store;
		this.#body = deps.body;
		this.#encode = deps.encode;
		this.#name = deps.name;
	}

	/**
	 * 키를 선점하고 본문을 실행한 뒤 응답을 남긴다.
	 * 본문이 Err 면 실행기가 롤백하므로 키도 도메인 쓰기도 남지 않는다(F16 §5.2 — 실패는 저장하지 않는다).
	 * `complete` 가 던진 예외도 여기서 잡지 않는다 — 같은 트랜잭션이라 실행기가 함께 롤백한다.
	 */
	handle(
		ctx: Ctx,
		input: In,
		scope: IdempotencyScope,
	): Promise<Result<IdempotentOutcome<R>, AppError>> {
		return this.#runner.run<IdempotentOutcome<R>, AppError>(
			async (tx) => {
				const claimed = await this.#store.claim(tx, scope);
				if (!claimed.ok) {
					return claimed;
				}
				// 재생이면 본문을 부르지 않는다. 쓴 것이 없으므로 커밋해도 무해하다.
				if (claimed.value.kind === "replay") {
					return Result.ok({
						replayed: true,
						response: claimed.value.response,
					});
				}
				const body = await this.#body(tx, ctx, input);
				if (!body.ok) {
					return body;
				}
				const response = this.#encode(body.value);
				await this.#store.complete(tx, scope, response);
				return Result.ok({ replayed: false, value: body.value, response });
			},
			{ name: this.#name },
		);
	}
}
