// 트랜잭션 경계의 단일 구현 — 열기·시간 제한·now 고정·커밋/롤백·오류 사상(연결 불가·시간 초과는 일시 장애로 분류)·중첩 판정·직렬화 재시도(선택).
// 관측자 호출(재시도·종료 지표, 느린 tx warn)과 드라이버 오류의 cause 정화(바인드 값이 오류 표면으로 새지 않게)도 이 파일의 책임이다.
// 지표를 모으는 레지스트리·`/metrics` 노출은 책임이 아니다(TD-8 8-11).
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
import { DrizzleQueryError } from "drizzle-orm";
import type { BunSQLDatabase } from "drizzle-orm/bun-sql";
import {
	DEFAULT_STATEMENT_TIMEOUT_MS,
	MAX_STATEMENT_TIMEOUT_MS,
	txSettings,
} from "./adapter/postgres/raw/tx-settings.ts";
import { type DbPool, handleOf, type PoolHandle } from "./pool.ts";

// Drizzle 트랜잭션에서 rollback·setTransaction 을 뺀 타입이다. 롤백은 Err 를 돌려주는 것으로만 한다 —
// tx.rollback() 은 예외를 던져 PermanentError 로 잘못 분류된다. 하위 작업은 db.transaction()(savepoint)으로 한다.
type DrizzleTx = Parameters<
	Parameters<BunSQLDatabase<Record<string, never>>["transaction"]>[0]
>[0];
type TxDb = Omit<DrizzleTx, "rollback" | "setTransaction">;

export type TxOptions = {
	/**
	 * 이 트랜잭션을 부르는 usecase 의 이름 — 지표 레이블 `usecase` 와 느린 tx 로그의 `usecase` 값이다(생략하면 `unnamed`).
	 * 코드 상수만 쓴다. 사용자 입력을 넣으면 지표 레이블의 값 종류가 무한히 늘어난다.
	 */
	readonly name?: string;
	readonly timeoutMs?: number;
	/**
	 * 직렬화 실패(40001)·교착(40P01)이면 롤백 뒤 fn 을 다시 실행한다(기본 꺼짐).
	 * fn 이 여러 번 실행될 수 있으므로 멱등 키가 있는 명령에만 켠다.
	 */
	readonly retryOnSerialization?: boolean;
};

export type TxContext = { readonly db: TxDb; readonly now: Instant };

// 재시도 이유 — Postgres condition name 이다. 레지스트리가 선초기화·정의에 읽을 정본이라 값 종류를 여기서 고정한다.
export const TX_RETRY_REASONS = [
	"serialization_failure",
	"deadlock_detected",
] as const;
export type TxRetryReason = (typeof TX_RETRY_REASONS)[number];

// run 의 끝 모양 — ok 는 커밋, domain_error 는 fn 이 Err 를 돌려줘 롤백, transient 는 UoW 가 만들었거나 콜백이 던진 TransientError, permanent 는 UoW 가 만든 PermanentError 다.
export const TX_OUTCOMES = [
	"ok",
	"domain_error",
	"transient",
	"permanent",
] as const;
export type TxOutcome = (typeof TX_OUTCOMES)[number];

// "1초 넘는 트랜잭션"(설계 16 §8.7) — 이 값 자체는 느리지 않다(엄격 초과).
export const SLOW_TX_THRESHOLD_MS = 1000;

/**
 * UoW 가 지표 쪽에 넘기는 두 보고 — `app` 레이블은 모른다(구현이 앱 고정 레이블로 붙인다).
 * 구현은 던지지 않는다 — UoW 는 이 호출을 감싸지 않으므로 던지면 이미 커밋된 트랜잭션이 예외로 보일 수 있다.
 */
export type TxMetrics = {
	/** 재시도가 실제로 일어나기 직전마다 한 번(재시도 횟수를 소진한 마지막 실패는 재시도가 아니라 세지 않는다). */
	retried(reason: TxRetryReason): void;
	/** 트랜잭션을 시도한 run 이 끝날 때마다 정확히 한 번. `seconds` 는 재시도 대기까지 포함한 run 전체의 단조 시계 시간이다. */
	finished(usecase: string, outcome: TxOutcome, seconds: number): void;
};

/**
 * 조립 루트가 꽂는 관측자. `@pf/observability` 의 Logger 는 `log` 를 구조적으로 만족한다(@pf/db 는 modules 를 임포트할 수 없다 — B7).
 * 둘 다 던지지 않아야 한다(위 `TxMetrics` 와 같은 이유).
 */
export type TxObservers = {
	readonly log?: {
		warn(msg: string, fields: Readonly<Record<string, unknown>>): void;
	};
	readonly metrics?: TxMetrics;
};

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
const RETRY_REASON_BY_SQLSTATE: ReadonlyMap<string, TxRetryReason> = new Map([
	["40001", "serialization_failure"],
	["40P01", "deadlock_detected"],
]);
const UNNAMED_USECASE = "unnamed";
const MAX_RETRIES = 2;
const MIN_RETRY_DELAY_MS = 20;
const MAX_RETRY_DELAY_MS = 50;
// 오류 cause 고리를 따라가는 깊이 상한 — 순환 cause 에서 멈추기 위한 것이다.
const MAX_CAUSE_DEPTH = 5;

// 일시 장애로 보는 SQLSTATE — 임계값 상수다. 기다리거나 다시 시도하면 낫는 것만 넣는다(설계 §8.7).
// 연결 불가(08 계열 중 프로토콜 위반 08P01 제외·57P01~03·53300)와 시간 초과(57014 statement·55P03 lock·25P03 idle in tx·57P05 idle session).
const TRANSIENT_SQLSTATES: ReadonlySet<string> = new Set([
	"08000",
	"08001",
	"08003",
	"08004",
	"08006",
	"08007",
	"57P01",
	"57P02",
	"57P03",
	"53300",
	"57014",
	"55P03",
	"25P03",
	"57P05",
]);
// Bun.SQL 이 연결 계열에 붙이는 자체 코드(`errno` 없이 `code` 만 온다). TLS·인증·프로토콜·서버 오류(ERR_POSTGRES_SERVER_ERROR)·
// 클라이언트 취소는 기다려도 낫지 않거나 SQLSTATE 로 따로 판정되므로 넣지 않는다.
const TRANSIENT_CLIENT_CODES: ReadonlySet<string> = new Set([
	"ERR_POSTGRES_CONNECTION_CLOSED",
	"ERR_POSTGRES_CONNECTION_FAILED",
	"ERR_POSTGRES_CONNECTION_REFUSED",
	"ERR_POSTGRES_CONNECTION_TIMEOUT",
	"ERR_POSTGRES_IDLE_TIMEOUT",
	"ERR_POSTGRES_LIFETIME_TIMEOUT",
]);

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
		if (typeof errno === "string" && RETRY_REASON_BY_SQLSTATE.has(errno)) {
			return errno;
		}
		current = current.cause;
	}
	return undefined;
}

/**
 * 드라이버 오류를 일시 장애(연결 불가·시간 초과)와 영구로 가르고, 찾은 SQLSTATE·Bun 클라이언트 코드를 함께 돌려준다.
 * `sqlstate`·`clientCode` 는 cause 고리에서 처음 만난 문자열이고, `transient` 는 고리의 어느 오류든 집합에 들면 참이다.
 * 연결 거부는 `errno` 없이 `code` 만 오므로 두 축을 모두 본다. 재시도 판정은 하지 않는다(그것은 retryableSqlstate).
 */
export function classifyDbError(error: unknown): {
	readonly transient: boolean;
	readonly sqlstate: string | undefined;
	readonly clientCode: string | undefined;
} {
	let transient = false;
	let sqlstate: string | undefined;
	let clientCode: string | undefined;
	let current: unknown = error;
	for (
		let depth = 0;
		depth < MAX_CAUSE_DEPTH && current instanceof Error;
		depth += 1
	) {
		const errno: unknown = Reflect.get(current, "errno");
		if (typeof errno === "string") {
			sqlstate ??= errno;
			transient ||= TRANSIENT_SQLSTATES.has(errno);
		}
		const code: unknown = Reflect.get(current, "code");
		if (typeof code === "string") {
			clientCode ??= code;
			transient ||= TRANSIENT_CLIENT_CODES.has(code);
		}
		current = current.cause;
	}
	return { transient, sqlstate, clientCode };
}

/** [0, 1) 난수를 20 이상 50 이하의 정수 ms 로 바꾼다(양 끝 포함). 난수는 호출 쪽이 넣어 경계를 시험할 수 있다. */
export function retryDelayMs(random: number): number {
	return (
		MIN_RETRY_DELAY_MS +
		Math.floor(random * (MAX_RETRY_DELAY_MS - MIN_RETRY_DELAY_MS + 1))
	);
}

/** run 전체 시간이 "느린 트랜잭션" 인가 — 정확히 임계값이면 아니다. 경계를 단위 시험이 보도록 순수 함수로 둔다. */
export function isSlowTx(elapsedMs: number): boolean {
	return elapsedMs > SLOW_TX_THRESHOLD_MS;
}

/**
 * 오류의 cause 고리에 드라이버 출신 오류가 있는가 — 있으면 그 오류를 cause 로 실어 나르지 않는다.
 * Drizzle 의 DrizzleQueryError 는 메시지·params 에 바인드 값을 싣고, Bun.SQL 의 PostgresError.detail 은 위반한 키 값을 싣는다.
 * 판정은 셋이다: DrizzleQueryError · 문자열 errno(SQLSTATE) · `ERR_POSTGRES_` 접두 code. 깊이 한도로 끊겼는데 Error 가 남아 있으면
 * 못 본 곳에 있을 수 있으니 안전 쪽(참)이다. classifyDbError 의 clientCode 는 AppError 의 code 도 집어서 판정에 쓰지 않는다.
 */
function isDriverOrigin(error: unknown): boolean {
	let current: unknown = error;
	for (
		let depth = 0;
		depth < MAX_CAUSE_DEPTH && current instanceof Error;
		depth += 1
	) {
		if (current instanceof DrizzleQueryError) {
			return true;
		}
		if (typeof Reflect.get(current, "errno") === "string") {
			return true;
		}
		const code: unknown = Reflect.get(current, "code");
		if (typeof code === "string" && code.startsWith("ERR_POSTGRES_")) {
			return true;
		}
		current = current.cause;
	}
	return current instanceof Error;
}

// 드라이버 오류에서 진단에 남길 것은 SQLSTATE·클라이언트 코드 둘뿐이다 — 있는 것만 담는다.
function driverDetails(error: unknown): Record<string, string> {
	const { sqlstate, clientCode } = classifyDbError(error);
	return {
		...(sqlstate !== undefined && { sqlstate }),
		...(clientCode !== undefined && { clientCode }),
	};
}

// run 한 번의 끝 — 반환할 Result 와 관측에 쓸 끝 모양·시도 횟수.
type Settled<R> = {
	readonly result: R;
	readonly outcome: TxOutcome;
	readonly attempts: number;
};

// fn 이 Err 를 돌려줬을 때 트랜잭션을 롤백시키려고 던지는 내부 표지. 실제 Err 는 호출 쪽 지역 변수가 들고 있다.
class RollbackSignal extends Error {}

export class PostgresUnitOfWork implements UnitOfWork {
	readonly #pool: DbPool;
	readonly #clock: Clock;
	readonly #observers: TxObservers | undefined;

	constructor(pool: DbPool, clock: Clock, observers?: TxObservers) {
		this.#pool = pool;
		this.#clock = clock;
		this.#observers = observers;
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

		// 관측은 트랜잭션을 시도한 run 만 한다(위 사전 거절 셋은 tx 가 열리지 않았다). 단조 시계라 벽시계가 되돌아가도 음수가 되지 않는다.
		const startedAt = performance.now();
		const settled = await this.#attempt(
			handle.value,
			fn,
			timeoutMs,
			opts?.retryOnSerialization === true,
		);
		this.#finish(
			opts?.name ?? UNNAMED_USECASE,
			settled.outcome,
			settled.attempts,
			performance.now() - startedAt,
		);
		return settled.result;
	}

	// run 이 값을 돌려주는 모든 경로가 이 한 곳의 반환을 지난다 — 관측 호출이 빠지는 경로가 생기지 않게 한다.
	#finish(
		usecase: string,
		outcome: TxOutcome,
		attempts: number,
		elapsedMs: number,
	): void {
		this.#observers?.metrics?.finished(usecase, outcome, elapsedMs / 1000);
		if (isSlowTx(elapsedMs)) {
			// SQL·파라미터·오류 메시지는 싣지 않는다 — 바인드 값이 로그로 새지 않게(설계 16 §8.7).
			this.#observers?.log?.warn("느린 트랜잭션", {
				usecase,
				outcome,
				duration_ms: Math.round(elapsedMs),
				attempts,
			});
		}
	}

	async #attempt<T, E extends AppError>(
		handle: PoolHandle,
		fn: (tx: TxContext) => Promise<Result<T, E>>,
		timeoutMs: number,
		retryEnabled: boolean,
	): Promise<Settled<Result<T, E | PermanentError | TransientError>>> {
		// now 는 run 한 번에 한 번 고정한다 — 재시도해도 같은 값이다(설계: usecase 진입 시 고정).
		const now = this.#clock.now();
		for (let attempt = 1; ; attempt += 1) {
			const rolledBack: { failure?: Err<E> } = {};
			try {
				const committed = await handle.db.transaction(async (tx) => {
					await tx.execute(txSettings(timeoutMs));
					const outcome = await activeTx.run(true, () => fn({ db: tx, now }));
					if (!outcome.ok) {
						rolledBack.failure = outcome;
						throw new RollbackSignal();
					}
					return outcome;
				});
				return { result: committed, outcome: "ok", attempts: attempt };
			} catch (error) {
				// 도메인 오류(Err)는 재시도 대상이 아니다.
				if (
					error instanceof RollbackSignal &&
					rolledBack.failure !== undefined
				) {
					return {
						result: rolledBack.failure,
						outcome: "domain_error",
						attempts: attempt,
					};
				}
				// 드라이버 출신이면 cause 를 싣지 않고 SQLSTATE·클라이언트 코드만 details 로 남긴다(바인드 값 누출 차단 — TD-8 8-10).
				// 콜백의 일반 예외·장애 주입은 바인드 값이 없어 진단을 위해 cause 를 보존한다.
				const driver = isDriverOrigin(error);
				const sqlstate = retryEnabled ? retryableSqlstate(error) : undefined;
				if (sqlstate === undefined) {
					// 콜백(저장소)이 이미 일시 장애로 분류해 던진 것은 그대로 낸다 — 다시 분류하면 영구 실패(500)가 된다.
					// 고리에 드라이버 오류가 있으면 아래 정화 경로로 보낸다.
					if (!driver && error instanceof TransientError) {
						return {
							result: Result.err(error),
							outcome: "transient",
							attempts: attempt,
						};
					}
					// 재시도 대상이 아니면 연결 불가·시간 초과만 일시 장애로 갈라 낸다(재시도는 하지 않는다 — 설계 §8.2).
					if (classifyDbError(error).transient) {
						return {
							result: Result.err(
								new TransientError({
									message: "데이터베이스 연결 불가 또는 시간 초과",
									details: driverDetails(error),
									...(!driver && { cause: error }),
								}),
							),
							outcome: "transient",
							attempts: attempt,
						};
					}
					return {
						result: Result.err(
							new PermanentError({
								message: "트랜잭션 중 예기치 않은 오류가 났다",
								...(driver && { details: driverDetails(error) }),
								...(!driver && { cause: error }),
							}),
						),
						outcome: "permanent",
						attempts: attempt,
					};
				}
				if (attempt > MAX_RETRIES) {
					return {
						// 재시도 대상 SQLSTATE 는 errno 로만 찾으므로 드라이버 출신이다 — cause 를 싣지 않는다.
						result: Result.err(
							new TransientError({
								message: "직렬화 실패·교착 재시도 횟수를 다 썼다",
								details: { sqlstate, attempts: attempt },
							}),
						),
						outcome: "transient",
						attempts: attempt,
					};
				}
				const reason = RETRY_REASON_BY_SQLSTATE.get(sqlstate);
				if (reason !== undefined) {
					this.#observers?.metrics?.retried(reason);
				}
			}
			// 롤백이 끝난 뒤·트랜잭션 맥락 밖이라 대기 중에 연결을 쥐지 않는다.
			await Bun.sleep(retryDelayMs(Math.random()));
		}
	}
}
