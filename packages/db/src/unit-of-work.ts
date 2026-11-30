// 트랜잭션 경계의 단일 구현 — 열기·시간 제한·now 고정·커밋/롤백·오류 사상·중첩 판정·직렬화 재시도(선택).
// 지표·로그는 이 파일의 책임이 아니다(TD-8 8-1).
import { AsyncLocalStorage } from "node:async_hooks";
import {
	type AppError,
	type Clock,
	type Err,
	type Instant,
	PermanentError,
	Result,
	TransientError,
} from "@pf/kernel";
import type { BunSQLDatabase } from "drizzle-orm/bun-sql";
import {
	DEFAULT_STATEMENT_TIMEOUT_MS,
	MAX_STATEMENT_TIMEOUT_MS,
	txSettings,
} from "./adapter/postgres/raw/tx-settings.ts";
import { type DbPool, handleOf } from "./pool.ts";

// Drizzle 트랜잭션에서 rollback·setTransaction 을 뺀 타입이다. 롤백은 Err 를 돌려주는 것으로만 한다 —
// tx.rollback() 은 예외를 던져 PermanentError 로 잘못 분류된다. 하위 작업은 db.transaction()(savepoint)으로 한다.
type DrizzleTx = Parameters<
	Parameters<BunSQLDatabase<Record<string, never>>["transaction"]>[0]
>[0];
type TxDb = Omit<DrizzleTx, "rollback" | "setTransaction">;

export type TxOptions = {
	readonly timeoutMs?: number;
	/**
	 * 직렬화 실패(40001)·교착(40P01)이면 롤백 뒤 fn 을 다시 실행한다(기본 꺼짐).
	 * fn 이 여러 번 실행될 수 있으므로 멱등 키가 있는 명령에만 켠다.
	 */
	readonly retryOnSerialization?: boolean;
};

export type TxContext = { readonly db: TxDb; readonly now: Instant };

export interface UnitOfWork {
	run<T, E extends AppError>(
		fn: (tx: TxContext) => Promise<Result<T, E>>,
		opts?: TxOptions,
	): Promise<Result<T, E | PermanentError | TransientError>>;
}

// 중첩 판정용 표지. 저장소는 인스턴스가 아니라 모듈 하나다 — 다른 UoW 인스턴스로 감싸도 중첩이다.
// 전역 불리언이 아니라 비동기 맥락을 따라가야 `Promise.all` 로 동시에 도는 두 run 이 중첩으로 오인되지 않는다.
const activeTx = new AsyncLocalStorage<true>();

// 재시도 값은 설계(16-cross-cutting §8.7)가 정한 것이다 — 최대 2회 재시도(fn 최대 3번 실행), 20~50ms 지터.
const RETRYABLE_SQLSTATES: ReadonlySet<string> = new Set(["40001", "40P01"]);
const MAX_RETRIES = 2;
const MIN_RETRY_DELAY_MS = 20;
const MAX_RETRY_DELAY_MS = 50;
// 오류 cause 고리를 따라가는 깊이 상한 — 순환 cause 에서 멈추기 위한 것이다.
const MAX_CAUSE_DEPTH = 5;

/**
 * 오류와 그 cause 고리에서 재시도 대상 SQLSTATE 를 찾는다. 없으면 undefined.
 * Bun.SQL 의 PostgresError 는 SQLSTATE 를 `errno` 에 담고(`code` 는 ERR_POSTGRES_SERVER_ERROR 다), Drizzle 은 질의 오류를 감싸 cause 에 원본을 둔다.
 */
export function retryableSqlstate(error: unknown): string | undefined {
	let current: unknown = error;
	for (
		let depth = 0;
		depth < MAX_CAUSE_DEPTH && current instanceof Error;
		depth += 1
	) {
		const errno: unknown = Reflect.get(current, "errno");
		if (typeof errno === "string" && RETRYABLE_SQLSTATES.has(errno)) {
			return errno;
		}
		current = current.cause;
	}
	return undefined;
}

/** [0, 1) 난수를 20 이상 50 이하의 정수 ms 로 바꾼다(양 끝 포함). 난수는 호출 쪽이 넣어 경계를 시험할 수 있다. */
export function retryDelayMs(random: number): number {
	return (
		MIN_RETRY_DELAY_MS +
		Math.floor(random * (MAX_RETRY_DELAY_MS - MIN_RETRY_DELAY_MS + 1))
	);
}

// fn 이 Err 를 돌려줬을 때 트랜잭션을 롤백시키려고 던지는 내부 표지. 실제 Err 는 호출 쪽 지역 변수가 들고 있다.
class RollbackSignal extends Error {}

export class PostgresUnitOfWork implements UnitOfWork {
	readonly #pool: DbPool;
	readonly #clock: Clock;

	constructor(pool: DbPool, clock: Clock) {
		this.#pool = pool;
		this.#clock = clock;
	}

	async run<T, E extends AppError>(
		fn: (tx: TxContext) => Promise<Result<T, E>>,
		opts?: TxOptions,
	): Promise<Result<T, E | PermanentError | TransientError>> {
		const timeoutMs = opts?.timeoutMs ?? DEFAULT_STATEMENT_TIMEOUT_MS;
		if (
			!Number.isSafeInteger(timeoutMs) ||
			timeoutMs <= 0 ||
			timeoutMs > MAX_STATEMENT_TIMEOUT_MS
		) {
			return Result.err(
				new PermanentError({
					message: "timeoutMs 는 1 이상 2147483647 이하의 정수여야 한다",
					details: { timeoutMs },
				}),
			);
		}
		if (activeTx.getStore() !== undefined) {
			return Result.err(
				new PermanentError({
					message: "UnitOfWork.run 안에서 run 을 다시 열 수 없다(중첩 금지)",
				}),
			);
		}
		const handle = handleOf(this.#pool);
		if (!handle.ok) {
			return handle;
		}

		const retryEnabled = opts?.retryOnSerialization === true;
		// now 는 run 한 번에 한 번 고정한다 — 재시도해도 같은 값이다(설계: usecase 진입 시 고정).
		const now = this.#clock.now();
		for (let attempt = 1; ; attempt += 1) {
			const rolledBack: { failure?: Err<E> } = {};
			try {
				return await handle.value.db.transaction(async (tx) => {
					await tx.execute(txSettings(timeoutMs));
					const outcome = await activeTx.run(true, () => fn({ db: tx, now }));
					if (!outcome.ok) {
						rolledBack.failure = outcome;
						throw new RollbackSignal();
					}
					return outcome;
				});
			} catch (error) {
				// 도메인 오류(Err)는 재시도 대상이 아니다.
				if (
					error instanceof RollbackSignal &&
					rolledBack.failure !== undefined
				) {
					return rolledBack.failure;
				}
				const sqlstate = retryEnabled ? retryableSqlstate(error) : undefined;
				if (sqlstate === undefined) {
					return Result.err(
						new PermanentError({
							message: "트랜잭션 중 예기치 않은 오류가 났다",
							cause: error,
						}),
					);
				}
				if (attempt > MAX_RETRIES) {
					return Result.err(
						new TransientError({
							message: "직렬화 실패·교착 재시도 횟수를 다 썼다",
							details: { sqlstate, attempts: attempt },
							cause: error,
						}),
					);
				}
			}
			// 롤백이 끝난 뒤·트랜잭션 맥락 밖이라 대기 중에 연결을 쥐지 않는다.
			await Bun.sleep(retryDelayMs(Math.random()));
		}
	}
}
