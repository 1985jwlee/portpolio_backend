// 시험용 UnitOfWork — in-memory 저장소와 짝을 이룬다. 실제 PostgresUnitOfWork 의 오류 계약 둘만 흉내 낸다:
// fn 이 돌려준 Err 는 그대로 돌려주고, fn 이 던진 TransientError 는 그대로, 그 밖의 것은 PermanentError({ cause }) 로 감싼다(unit-of-work.ts 의 catch).
// 중첩 금지·롤백·연결 오류 분류·재시도는 흉내 내지 않는다 — in-memory 에는 tx 가 없고 시험이 그 성질을 쓰지 않는다.
import type { TxContext, UnitOfWork } from "@pf/db";
import {
	type AppError,
	type Clock,
	type Instant,
	PermanentError,
	Result,
	TransientError,
} from "@pf/kernel";

/** 어떤 속성에 닿아도 던지는 db 대역 — in-memory 저장소는 tx 를 쓰지 않으므로, 쓰면 즉시 드러난다. */
const untouchableDb: object = new Proxy(
	{},
	{
		get(_target, property) {
			throw new Error(
				`가짜 tx 의 db 는 쓸 수 없다(접근: ${String(property)}) — in-memory 저장소는 tx 를 쓰지 않는다`,
			);
		},
	},
);

/** 시험이 저장소를 직접 부를 때 넘기는 tx. */
export function fakeTx(now: Instant): TxContext {
	// SAFETY: TxContext.db 는 Drizzle 트랜잭션 전체 타입이라 대역으로 채울 수 없다. in-memory 저장소는 db 를 읽지 않고, 읽으면 위 대역이 던진다.
	return { db: untouchableDb, now } as unknown as TxContext;
}

export class FakeUnitOfWork implements UnitOfWork {
	readonly #clock: Clock;
	#runs = 0;

	constructor(clock: Clock) {
		this.#clock = clock;
	}

	/** `run` 을 연 횟수 — usecase 가 시도·호출마다 tx 를 여는지 단언하는 데 쓴다. */
	get runs(): number {
		return this.#runs;
	}

	async run<T, E extends AppError>(
		fn: (tx: TxContext) => Promise<Result<T, E>>,
	): Promise<Result<T, E | PermanentError | TransientError>> {
		this.#runs += 1;
		try {
			return await fn(fakeTx(this.#clock.now()));
		} catch (error) {
			if (error instanceof TransientError) {
				return Result.err(error);
			}
			return Result.err(
				new PermanentError({
					message: "트랜잭션 중 예기치 않은 오류가 났다",
					cause: error,
				}),
			);
		}
	}
}
