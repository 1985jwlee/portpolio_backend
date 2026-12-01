// UnitOfWork(L3) — 커밋·롤백·예외·중첩·시간 제한·now 고정을 실제 Postgres 에서 본다.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
	createDbPool,
	type DbPool,
	PostgresUnitOfWork,
	runMigrations,
	type TxContext,
} from "@pf/db";
import {
	type Clock,
	ConflictError,
	PermanentError,
	Result,
	TransientError,
} from "@pf/kernel";
import { sql } from "drizzle-orm";
import {
	adminUrl,
	alphaItem,
	deferred,
	FIXTURE_MODULES,
	freshDatabase,
	queryRows,
	within,
} from "./support.ts";

const TIMEOUT_MS = 30_000;
const GATE_MS = 10_000;
const FIXED_NOW = new Date("2026-01-02T03:04:05.000Z");

let database: Awaited<ReturnType<typeof freshDatabase>>;
let pool: DbPool;
let clockCalls = 0;
const clock: Clock = {
	now: () => {
		clockCalls += 1;
		return FIXED_NOW;
	},
};
let uow: PostgresUnitOfWork;

beforeAll(async () => {
	database = await freshDatabase();
	pool = createDbPool({ url: database.url });
	const migrated = await runMigrations(pool, {
		modules: [
			{
				name: "alpha",
				folder: join(FIXTURE_MODULES, "alpha", "migrations"),
			},
		],
		roles: { roles: [], tables: {} },
	});
	expect(migrated.ok).toBe(true);
	uow = new PostgresUnitOfWork(pool, clock);
}, TIMEOUT_MS);

afterAll(async () => {
	await pool.close(5_000);
	await database.drop();
});

async function itemIds(): Promise<number[]> {
	const rows = await queryRows(
		database.url,
		"select id from alpha.item order by id",
	);
	return rows.map((row) => Number(row.id));
}

// 드라이버 오류는 Drizzle 이 DrizzleQueryError 로 감싸므로 cause 사슬을 따라 SQLSTATE(errno)를 찾는다.
function sqlstateOf(error: unknown): unknown {
	let current: unknown = error;
	for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
		const errno: unknown = Reflect.get(current, "errno");
		if (typeof errno === "string") {
			return errno;
		}
		current = current.cause;
	}
	return undefined;
}

describe("PostgresUnitOfWork.run", () => {
	test(
		"Ok → 커밋되어 다른 연결에 보이고 그 Ok 가 그대로 돌아온다",
		async () => {
			const result = await uow.run(async (tx) => {
				await tx.db
					.insert(alphaItem)
					.values({ id: 1, entryId: 1, actorId: "a" });
				return Result.ok("done");
			});
			expect(result).toEqual({ ok: true, value: "done" });
			expect(await itemIds()).toEqual([1]);
		},
		TIMEOUT_MS,
	);

	test(
		"Err → 롤백되어 행이 없고 받은 것은 같은 Err 객체다",
		async () => {
			const failure = new ConflictError();
			const result = await uow.run(async (tx) => {
				await tx.db
					.insert(alphaItem)
					.values({ id: 2, entryId: 2, actorId: "a" });
				return Result.err(failure);
			});
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error).toBe(failure);
			}
			expect(await itemIds()).toEqual([1]);
		},
		TIMEOUT_MS,
	);

	test(
		"콜백 예외 → 롤백되어 행이 없고 PermanentError 가 원인(cause)을 보존한다",
		async () => {
			const boom = new Error("boom");
			const result = await uow.run(async (tx) => {
				await tx.db
					.insert(alphaItem)
					.values({ id: 3, entryId: 3, actorId: "a" });
				throw boom;
			});
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error).toBeInstanceOf(PermanentError);
				expect(result.error.cause).toBe(boom);
			}
			expect(await itemIds()).toEqual([1]);
		},
		TIMEOUT_MS,
	);

	test(
		"중첩 run → 안쪽 fn 은 불리지 않고 PermanentError, 바깥은 영향받지 않는다",
		async () => {
			let innerCalled = false;
			// 다른 UoW 인스턴스로 감싸도 중첩이다 — 저장소가 인스턴스가 아니라 모듈 하나라서다.
			const other = new PostgresUnitOfWork(pool, clock);
			const result = await uow.run(async () => {
				const inner = await other.run(async () => {
					innerCalled = true;
					return Result.ok(1);
				});
				expect(inner.ok).toBe(false);
				if (!inner.ok) {
					expect(inner.error).toBeInstanceOf(PermanentError);
				}
				return Result.ok("outer");
			});
			expect(innerCalled).toBe(false);
			expect(result).toEqual({ ok: true, value: "outer" });
		},
		TIMEOUT_MS,
	);

	test(
		"동시에 도는 두 run 은 중첩이 아니라 둘 다 Ok 다",
		async () => {
			// 첫 run 이 fn 안에 머무는 동안 *바깥 맥락에서* 둘째 run 을 시작한다 — 시작 시점 판정이 전역 불리언이면 여기서 중첩으로 오인된다.
			const entered = deferred();
			const finish = deferred();
			const firstRun = uow.run(async () => {
				entered.resolve();
				await finish.promise;
				return Result.ok("one");
			});
			const second = await (async () => {
				try {
					await within("첫 run 이 fn 에 진입", entered.promise, GATE_MS);
					return await uow.run(async () => Result.ok("two"));
				} finally {
					finish.resolve();
				}
			})();
			const first = await within("첫 run 종료", firstRun, GATE_MS);
			expect(second.ok).toBe(true);
			expect(first.ok).toBe(true);
		},
		TIMEOUT_MS,
	);

	test(
		"tx 안의 시간 제한이 5s·10s·2s 이고 timeoutMs 는 statement_timeout 만 바꾼다",
		async () => {
			const read = (tx: TxContext) =>
				tx.db.execute(
					sql`select current_setting('statement_timeout') as st, current_setting('idle_in_transaction_session_timeout') as idle, current_setting('lock_timeout') as lock`,
				);
			const defaults = await uow.run(async (tx) => Result.ok(await read(tx)));
			const custom = await uow.run(async (tx) => Result.ok(await read(tx)), {
				timeoutMs: 1500,
			});
			if (!defaults.ok || !custom.ok) {
				throw new Error("두 run 모두 Ok 여야 한다");
			}
			const [d] = defaults.value;
			const [c] = custom.value;
			expect([d?.st, d?.idle, d?.lock]).toEqual(["5s", "10s", "2s"]);
			expect([c?.st, c?.idle, c?.lock]).toEqual(["1500ms", "10s", "2s"]);
		},
		TIMEOUT_MS,
	);

	test(
		"시간 제한은 트랜잭션 로컬이다 — 풀 연결을 모두 거친 뒤 tx 밖의 읽기에서 statement_timeout 은 서버 기본값(0)이다",
		async () => {
			// 풀(최대 10)의 연결을 전부 tx 로 한 번씩 거치게 한 뒤, 같은 풀의 tx 밖 읽기를 연결 수보다 많이 동시에 낸다.
			// set_config 의 셋째 인자가 false(세션 값)로 바뀌면 일부 읽기가 1500ms 를 본다.
			for (let i = 0; i < 12; i += 1) {
				const run = await uow.run(async () => Result.ok(i), {
					timeoutMs: 1500,
				});
				expect(run.ok).toBe(true);
			}
			const reads = await Promise.all(
				Array.from({ length: 12 }, () =>
					pool.read
						.select({ st: sql<string>`current_setting('statement_timeout')` })
						.from(sql`(select 1) as one`),
				),
			);
			expect(new Set(reads.flat().map((row) => row.st))).toEqual(
				new Set(["0"]),
			);
		},
		TIMEOUT_MS,
	);

	test(
		"timeoutMs 를 작게, pg_sleep 을 길게 → Err(TransientError) 이고 원인이 57014(query_canceled)다",
		async () => {
			// pg_sleep 은 제한의 10배 이상이다 — 실시계라 여유가 필요하다.
			const result = await uow.run(
				async (tx) => {
					await tx.db.execute(sql`select pg_sleep(3)`);
					return Result.ok(1);
				},
				{ timeoutMs: 300 },
			);
			expect(result.ok).toBe(false);
			if (!result.ok) {
				// 시간 초과는 일시 장애로 분류한다(TD-8 8-1) — 원인 cause 는 그대로 보존한다.
				expect(result.error).toBeInstanceOf(TransientError);
				expect(result.error.details).toMatchObject({ sqlstate: "57014" });
				expect(sqlstateOf(result.error.cause)).toBe("57014");
			}
		},
		TIMEOUT_MS,
	);

	test(
		"tx.now 는 주입한 시계의 값이고 run 당 시계를 한 번만 읽는다",
		async () => {
			const before = clockCalls;
			const result = await uow.run(async (tx) => Result.ok(tx.now));
			expect(result.ok).toBe(true);
			if (result.ok) {
				expect(result.value).toBe(FIXED_NOW);
			}
			expect(clockCalls - before).toBe(1);
		},
		TIMEOUT_MS,
	);
});

// 연결 오류 분류(TD-8 8-1) — 연결 불가·끊김은 TransientError 로 낸다(재시도는 하지 않는다).
// 단언은 특정 코드 하나가 아니라 "TransientError 이고 details 의 값이 연결 계열 집합 안"이다 — 끊김의 실제 모양이 드라이버 버전에 따라 갈릴 수 있어서다.
describe("PostgresUnitOfWork.run — 연결 오류 분류 (TD-8 8-1)", () => {
	const CONNECTION_SQLSTATES = new Set([
		"08000",
		"08001",
		"08003",
		"08004",
		"08006",
		"08007",
		"57P01",
		"57P02",
		"57P03",
	]);
	const CONNECTION_CLIENT_CODES = new Set([
		"ERR_POSTGRES_CONNECTION_CLOSED",
		"ERR_POSTGRES_CONNECTION_FAILED",
		"ERR_POSTGRES_CONNECTION_REFUSED",
		"ERR_POSTGRES_CONNECTION_TIMEOUT",
	]);

	// details 의 sqlstate 또는 clientCode 가 연결 계열 집합에 든다.
	function inConnectionSet(details: unknown): boolean {
		if (typeof details !== "object" || details === null) {
			return false;
		}
		const sqlstate: unknown = Reflect.get(details, "sqlstate");
		const clientCode: unknown = Reflect.get(details, "clientCode");
		return (
			(typeof sqlstate === "string" && CONNECTION_SQLSTATES.has(sqlstate)) ||
			(typeof clientCode === "string" &&
				CONNECTION_CLIENT_CODES.has(clientCode))
		);
	}

	test(
		"닿지 않는 주소 → Err(TransientError), fn 은 불리지 않고 details 가 연결 계열 코드다",
		async () => {
			const deadPool = createDbPool({ url: "postgres://u:p@127.0.0.1:1/none" });
			try {
				let called = false;
				const result = await new PostgresUnitOfWork(deadPool, clock).run(
					async () => {
						called = true;
						return Result.ok(1);
					},
				);
				expect(called).toBe(false);
				expect(result.ok).toBe(false);
				if (!result.ok) {
					expect(result.error).toBeInstanceOf(TransientError);
					expect(inConnectionSet(result.error.details)).toBe(true);
				}
			} finally {
				await deadPool.close(5_000);
			}
		},
		TIMEOUT_MS,
	);

	test(
		"tx 도중 백엔드가 종료되면 → Err(TransientError), details 가 연결 계열 코드다",
		async () => {
			// 이 시험이 연결을 잃으므로 같은 파일의 다른 시험이 영향받지 않게 전용 풀을 쓴다.
			const ownPool = createDbPool({ url: database.url });
			const admin = new Bun.SQL(adminUrl());
			try {
				const result = await new PostgresUnitOfWork(ownPool, clock).run(
					async (tx) => {
						const rows = await tx.db.execute(
							sql`select pg_backend_pid() as pid`,
						);
						const pid = Number(rows[0]?.pid);
						await admin`select pg_terminate_backend(${pid})`;
						await tx.db.execute(sql`select 1`);
						return Result.ok(1);
					},
				);
				expect(result.ok).toBe(false);
				if (!result.ok) {
					expect(result.error).toBeInstanceOf(TransientError);
					expect(inConnectionSet(result.error.details)).toBe(true);
				}
			} finally {
				await admin.close();
				await ownPool.close(5_000);
			}
		},
		TIMEOUT_MS,
	);
});

// 직렬화 재시도 — 오류는 fn 안에서 `RAISE … USING ERRCODE` 로 주입한다. 진짜 Postgres 오류라 Bun.SQL·Drizzle 의 오류 감싸기를
// 그대로 지나가고, 한 연결로 결정적이다(두 연결 교착이나 격리 수준 변경이 필요 없다). 재시도 대기는 최대 100ms 라 시간 단언은 하지 않는다.
describe("PostgresUnitOfWork.run — retryOnSerialization", () => {
	const ON = { retryOnSerialization: true };

	// sqlstate 는 시험 안 상수만 넘긴다 — DO 블록은 바인드를 못 받아 문자열로 이어 붙인다.
	function raise(tx: TxContext, sqlstate: string) {
		return tx.db.execute(
			sql.raw(
				`do $$ begin raise exception 'inject' using errcode = '${sqlstate}'; end $$`,
			),
		);
	}

	// 처음 failures 개 시도는 차례로 주입하고 그 뒤에는 Ok(시도 번호)를 돌려준다.
	async function runFailing(
		failures: ReadonlyArray<string>,
		opts?: { retryOnSerialization?: boolean },
	) {
		let attempts = 0;
		const result = await uow.run(async (tx) => {
			const failure = failures[attempts];
			attempts += 1;
			if (failure !== undefined) {
				await raise(tx, failure);
			}
			return Result.ok(attempts);
		}, opts);
		return { result, attempts };
	}

	test(
		"R1 켜짐 · 40001 을 두 번 던진 뒤 성공 → Ok, fn 은 3번 실행된다",
		async () => {
			const { result, attempts } = await runFailing(["40001", "40001"], ON);
			expect(result).toEqual({ ok: true, value: 3 });
			expect(attempts).toBe(3);
		},
		TIMEOUT_MS,
	);

	test(
		"R2 켜짐 · 40001 이 계속 → 재시도 2회 뒤 TransientError, fn 은 정확히 3번이다(경계)",
		async () => {
			const { result, attempts } = await runFailing(
				["40001", "40001", "40001", "40001", "40001"],
				ON,
			);
			expect(attempts).toBe(3);
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error).toBeInstanceOf(TransientError);
				expect(result.error.details).toEqual({
					sqlstate: "40001",
					attempts: 3,
				});
				expect(sqlstateOf(result.error.cause)).toBe("40001");
			}
		},
		TIMEOUT_MS,
	);

	test(
		"R3 켜짐 · 40P01(교착)을 한 번 던진 뒤 성공 → Ok, fn 은 2번",
		async () => {
			const { result, attempts } = await runFailing(["40P01"], ON);
			expect(result).toEqual({ ok: true, value: 2 });
			expect(attempts).toBe(2);
		},
		TIMEOUT_MS,
	);

	test(
		"R4 꺼짐(옵션 없음) · 40001 → PermanentError, fn 은 1번",
		async () => {
			const { result, attempts } = await runFailing(["40001"]);
			expect(attempts).toBe(1);
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error).toBeInstanceOf(PermanentError);
				expect(sqlstateOf(result.error.cause)).toBe("40001");
			}
		},
		TIMEOUT_MS,
	);

	test(
		"R5 켜짐 · 23505(unique_violation)는 재시도 대상이 아니다 → PermanentError, fn 은 1번",
		async () => {
			const { result, attempts } = await runFailing(["23505"], ON);
			expect(attempts).toBe(1);
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error).toBeInstanceOf(PermanentError);
			}
		},
		TIMEOUT_MS,
	);

	test(
		"R6 켜짐 · fn 이 Err(도메인 오류)를 돌려주면 재시도 없이 그 Err 가 그대로 돌아온다",
		async () => {
			let attempts = 0;
			const failure = new ConflictError();
			const result = await uow.run(async () => {
				attempts += 1;
				return Result.err(failure);
			}, ON);
			expect(attempts).toBe(1);
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error).toBe(failure);
			}
		},
		TIMEOUT_MS,
	);

	test(
		"R7 켜짐 · 첫 시도가 행을 쓰고 실패 → 그 행은 롤백되고 둘째 시도의 행만 커밋된다",
		async () => {
			let attempts = 0;
			const result = await uow.run(async (tx) => {
				attempts += 1;
				const id = 100 + attempts;
				await tx.db
					.insert(alphaItem)
					.values({ id, entryId: id, actorId: "retry" });
				if (attempts === 1) {
					await raise(tx, "40001");
				}
				return Result.ok(id);
			}, ON);
			expect(result).toEqual({ ok: true, value: 102 });
			const ids = await itemIds();
			expect(ids).toContain(102);
			expect(ids).not.toContain(101);
		},
		TIMEOUT_MS,
	);

	test(
		"R8 켜짐 · 재시도해도 시계는 run 당 한 번만 읽고 모든 시도의 tx.now 가 같다",
		async () => {
			const before = clockCalls;
			const seen: Date[] = [];
			const result = await uow.run(async (tx) => {
				seen.push(tx.now);
				if (seen.length < 3) {
					await raise(tx, "40001");
				}
				return Result.ok(seen.length);
			}, ON);
			expect(result).toEqual({ ok: true, value: 3 });
			expect(clockCalls - before).toBe(1);
			expect(seen.every((now) => now === FIXED_NOW)).toBe(true);
		},
		TIMEOUT_MS,
	);
});
