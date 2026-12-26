// UnitOfWork(L3) — 커밋·롤백·예외·중첩·시간 제한·now 고정을 실제 Postgres 에서 본다.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
	createDbPool,
	type DbPool,
	PostgresUnitOfWork,
	runMigrations,
	type TxContext,
	type TxObservers,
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

	// 저장소의 `guarded` 는 일시 장애를 TransientError 로 던진다 — 영구 실패로 다시 분류하면 503 이 500 이 된다.
	test(
		"콜백이 TransientError 를 던짐 → 롤백되고 같은 오류를 그대로 Err 로 낸다",
		async () => {
			const thrown = new TransientError({ details: { sqlstate: "57014" } });
			const result = await uow.run(async (tx) => {
				await tx.db
					.insert(alphaItem)
					.values({ id: 4, entryId: 4, actorId: "a" });
				throw thrown;
			});
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error).toBe(thrown);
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
				// 시간 초과는 일시 장애로 분류한다(TD-8 8-1) — 원인은 드라이버 오류라 cause 로 싣지 않고 details 의 SQLSTATE 로만 남긴다(8-10).
				expect(result.error).toBeInstanceOf(TransientError);
				expect(result.error.details).toMatchObject({ sqlstate: "57014" });
				expect("cause" in result.error).toBe(false);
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
				expect("cause" in result.error).toBe(false);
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
				expect(result.error.details).toMatchObject({ sqlstate: "40001" });
				expect("cause" in result.error).toBe(false);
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

// 바인드 값 정화(TD-8 8-10) — 드라이버 출신 오류는 cause 를 싣지 않는다. DrizzleQueryError 가 메시지·params 에 바인드 값을 그대로 싣고
// PostgresError.detail 이 키 값을 싣기 때문이다. 일반 예외·장애 주입은 바인드가 없으므로 cause 를 유지한다(위 "콜백 예외" 시험).
describe("PostgresUnitOfWork.run — 드라이버 오류 cause 정화 (TD-8 8-10)", () => {
	const SENTINEL = "SENTINEL-td8-10-9c41e7";

	// 오류가 밖으로 내보이는 모든 표면 — 메시지·details·Bun.inspect(cause 를 재귀 출력한다)·스택.
	function surfaces(error: unknown): string {
		const details: unknown =
			error instanceof Error ? Reflect.get(error, "details") : undefined;
		return [
			error instanceof Error ? error.message : "",
			JSON.stringify(details ?? null),
			Bun.inspect(error),
			String(error instanceof Error ? error.stack : ""),
		].join("\n");
	}

	test(
		"S1 센티널을 바인드로 실은 질의가 22P02 로 실패 → PermanentError 에 cause 가 없고 어느 표면에도 센티널이 없다",
		async () => {
			const result = await uow.run(async (tx) => {
				await tx.db.execute(sql`select ${SENTINEL}::int`);
				return Result.ok(1);
			});
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error).toBeInstanceOf(PermanentError);
				expect(surfaces(result.error)).not.toContain(SENTINEL);
				expect("cause" in result.error).toBe(false);
				expect(result.error.details).toMatchObject({ sqlstate: "22P02" });
			}
		},
		TIMEOUT_MS,
	);

	test(
		"S2 일반 예외·AppError 가 cause 로 싣는 드라이버 오류도 같다 — 고리 안쪽에 드라이버 오류가 있으면 정화한다",
		async () => {
			const result = await uow.run(async (tx) => {
				try {
					await tx.db.execute(sql`select ${SENTINEL}::int`);
				} catch (error) {
					throw new Error("감싼 예외", { cause: error });
				}
				return Result.ok(1);
			});
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect("cause" in result.error).toBe(false);
				expect(surfaces(result.error)).not.toContain(SENTINEL);
			}
		},
		TIMEOUT_MS,
	);

	test(
		"S3 cause 고리가 깊이 한도(5)를 넘어 드라이버 오류를 못 보면 안전 쪽으로 cause 를 버린다",
		async () => {
			const result = await uow.run(async (tx) => {
				let wrapped: unknown;
				try {
					await tx.db.execute(sql`select ${SENTINEL}::int`);
				} catch (error) {
					wrapped = error;
				}
				// 드라이버 오류를 6겹 아래에 둔다 — 고리를 5겹까지만 보면 못 본다.
				for (let i = 0; i < 6; i += 1) {
					wrapped = new Error(`겹 ${i}`, { cause: wrapped });
				}
				throw wrapped;
			});
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect("cause" in result.error).toBe(false);
				expect(surfaces(result.error)).not.toContain(SENTINEL);
			}
		},
		TIMEOUT_MS,
	);
});

// 관측자 호출(TD-8 8-1) — 느린 tx warn·재시도 이유·종료 보고. 기록용 가짜 관측자를 꽂아 호출 내용을 본다.
describe("PostgresUnitOfWork.run — 관측자 (TD-8 8-1)", () => {
	function recorder() {
		const warns: Array<{
			msg: string;
			fields: Readonly<Record<string, unknown>>;
		}> = [];
		const retried: string[] = [];
		const finished: Array<{
			usecase: string;
			outcome: string;
			seconds: number;
		}> = [];
		const observers: TxObservers = {
			log: {
				warn: (msg, fields) => {
					warns.push({ msg, fields });
				},
			},
			metrics: {
				retried: (reason) => {
					retried.push(reason);
				},
				finished: (usecase, outcome, seconds) => {
					finished.push({ usecase, outcome, seconds });
				},
			},
		};
		return { warns, retried, finished, observers };
	}

	function raise(tx: TxContext, sqlstate: string) {
		return tx.db.execute(
			sql.raw(
				`do $$ begin raise exception 'inject' using errcode = '${sqlstate}'; end $$`,
			),
		);
	}

	test(
		"V-1 1초를 넘는 tx → warn 1회, 필드는 usecase(name)·outcome·duration_ms·attempts 뿐이다",
		async () => {
			const seen = recorder();
			const result = await new PostgresUnitOfWork(
				pool,
				clock,
				seen.observers,
			).run(
				async () => {
					await Bun.sleep(1100);
					return Result.ok(1);
				},
				{ name: "test.slow" },
			);
			expect(result.ok).toBe(true);
			expect(seen.warns).toHaveLength(1);
			const [warn] = seen.warns;
			expect(warn?.msg).toBe("느린 트랜잭션");
			expect(Object.keys(warn?.fields ?? {}).sort()).toEqual([
				"attempts",
				"duration_ms",
				"outcome",
				"usecase",
			]);
			expect(warn?.fields).toMatchObject({
				usecase: "test.slow",
				outcome: "ok",
				attempts: 1,
			});
			expect(Number(warn?.fields.duration_ms)).toBeGreaterThanOrEqual(1000);
			expect(seen.finished).toHaveLength(1);
			expect(seen.finished[0]?.seconds).toBeGreaterThan(1);
		},
		TIMEOUT_MS,
	);

	test(
		"V-2 짧은 tx 는 warn 이 없고 name 을 생략하면 usecase 는 unnamed 다",
		async () => {
			const seen = recorder();
			const result = await new PostgresUnitOfWork(
				pool,
				clock,
				seen.observers,
			).run(async () => Result.ok(1));
			expect(result.ok).toBe(true);
			expect(seen.warns).toHaveLength(0);
			expect(seen.finished).toHaveLength(1);
			expect(seen.finished[0]).toMatchObject({
				usecase: "unnamed",
				outcome: "ok",
			});
		},
		TIMEOUT_MS,
	);

	test(
		"V-3 재시도 지표 — 40001 한 번 뒤 성공이면 retried 1회·finished ok, 소진이면 retried 2회·finished transient",
		async () => {
			const ON = { retryOnSerialization: true };
			const recovered = recorder();
			let attempts = 0;
			const ok = await new PostgresUnitOfWork(
				pool,
				clock,
				recovered.observers,
			).run(async (tx) => {
				attempts += 1;
				if (attempts === 1) {
					await raise(tx, "40001");
				}
				return Result.ok(attempts);
			}, ON);
			expect(ok).toEqual({ ok: true, value: 2 });
			expect(recovered.retried).toEqual(["serialization_failure"]);
			expect(recovered.finished).toHaveLength(1);
			expect(recovered.finished[0]).toMatchObject({ outcome: "ok" });

			const exhausted = recorder();
			const failed = await new PostgresUnitOfWork(
				pool,
				clock,
				exhausted.observers,
			).run(async (tx) => {
				await raise(tx, "40P01");
				return Result.ok(1);
			}, ON);
			expect(failed.ok).toBe(false);
			expect(exhausted.retried).toEqual([
				"deadlock_detected",
				"deadlock_detected",
			]);
			expect(exhausted.finished).toHaveLength(1);
			expect(exhausted.finished[0]).toMatchObject({ outcome: "transient" });
		},
		TIMEOUT_MS,
	);

	test(
		"V-4 outcome 사상 — 도메인 Err·콜백 예외·연결 거부가 각각 한 번씩 보고되고 사전 거절은 보고되지 않는다",
		async () => {
			const seen = recorder();
			const observed = new PostgresUnitOfWork(pool, clock, seen.observers);
			await observed.run(async () => Result.err(new ConflictError()), {
				name: "test.domain",
			});
			await observed.run(
				async () => {
					throw new Error("boom");
				},
				{ name: "test.crash" },
			);
			// 사전 거절 — tx 가 열리지 않으므로 보고하지 않는다.
			await observed.run(async () => Result.ok(1), { timeoutMs: 0 });
			await observed.run(async () => {
				const inner = await observed.run(async () => Result.ok(1));
				expect(inner.ok).toBe(false);
				return Result.ok(1);
			});
			expect(seen.finished.map((row) => [row.usecase, row.outcome])).toEqual([
				["test.domain", "domain_error"],
				["test.crash", "permanent"],
				["unnamed", "ok"],
			]);

			const deadPool = createDbPool({ url: "postgres://u:p@127.0.0.1:1/none" });
			try {
				const dead = recorder();
				const refused = await new PostgresUnitOfWork(
					deadPool,
					clock,
					dead.observers,
				).run(async () => Result.ok(1), { name: "test.refused" });
				expect(refused.ok).toBe(false);
				if (!refused.ok) {
					// 연결 거부도 드라이버 출신이라 cause 를 싣지 않는다(8-10).
					expect("cause" in refused.error).toBe(false);
				}
				expect(dead.finished.map((row) => [row.usecase, row.outcome])).toEqual([
					["test.refused", "transient"],
				]);
			} finally {
				await deadPool.close(5_000);
			}
		},
		TIMEOUT_MS,
	);
});
