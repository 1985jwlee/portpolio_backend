// 멱등 데코레이터 시험. 공개 표면(@pf/kernel)만 임포트한다. 실행기·저장소는 메모리 가짜를 쓴다.
import { describe, expect, test } from "bun:test";
import {
	type AppError,
	IdempotencyKeyReuseError,
	type IdempotencyScope,
	type IdempotencyStore,
	Idempotent,
	NotFoundError,
	RequestInProgressError,
	Result,
	type StoredResponse,
	type TransactionRunner,
	TransientError,
} from "@pf/kernel";

type Row = { readonly requestHash: string; readonly response?: StoredResponse };
type Table = Map<string, Row>;
type Tx = { readonly table: Table };

const SCOPE: IdempotencyScope = {
	actorKey: "user:1",
	key: "k-1",
	requestHash: "h-1",
};

const NAME = "test.idempotent";
// 본문이 같은 tx 에 남긴 표식. 커밋되면 남고, 실패로 롤백되면 사라져야 한다.
const MARKER = "body-marker";

function slot(scope: IdempotencyScope): string {
	return `${scope.actorKey}|${scope.key}`;
}

// 커밋·롤백 흉내 — 사본에서 실행하고 Ok 면 원본에 반영, Err 나 throw 면 버린다.
// 실제 UnitOfWork 가 던진 예외를 Err 로 바꾸는 것과 같게, throw 도 Err 로 돌려준다.
// 받은 이름(opts.name)은 runNames 에 호출마다 기록한다.
function fakeRunner(
	committed: Table,
	runNames: Array<string | undefined>,
): TransactionRunner<Tx> {
	return {
		async run(fn, opts) {
			runNames.push(opts?.name);
			const tx: Tx = { table: new Map(committed) };
			try {
				const result = await fn(tx);
				if (result.ok) {
					committed.clear();
					for (const [k, v] of tx.table) {
						committed.set(k, v);
					}
				}
				return result;
			} catch (error) {
				return Result.err(
					new TransientError({ message: "트랜잭션이 실패했다", cause: error }),
				);
			}
		},
	};
}

function fakeStore(failComplete: boolean): {
	readonly store: IdempotencyStore<Tx>;
	readonly calls: { complete: number };
} {
	const calls = { complete: 0 };
	const store: IdempotencyStore<Tx> = {
		async claim(tx, scope) {
			const row = tx.table.get(slot(scope));
			if (row === undefined) {
				tx.table.set(slot(scope), { requestHash: scope.requestHash });
				return Result.ok({ kind: "claimed" });
			}
			if (row.requestHash !== scope.requestHash) {
				return Result.err(new IdempotencyKeyReuseError());
			}
			if (row.response === undefined) {
				return Result.err(new RequestInProgressError());
			}
			return Result.ok({ kind: "replay", response: row.response });
		},
		async complete(tx, scope, response) {
			calls.complete += 1;
			if (failComplete) {
				throw new Error("저장소 장애");
			}
			tx.table.set(slot(scope), {
				requestHash: scope.requestHash,
				response,
			});
		},
	};
	return { store, calls };
}

type Body = (
	tx: Tx,
	ctx: undefined,
	input: number,
) => Promise<Result<number, AppError>>;

function setup(options: {
	readonly body?: Body;
	readonly failComplete?: boolean;
	readonly committed?: Table;
}) {
	const committed: Table = options.committed ?? new Map();
	const { store, calls } = fakeStore(options.failComplete === true);
	const bodyCalls = { n: 0 };
	const defaultBody: Body = async (tx, _ctx, input) => {
		tx.table.set(MARKER, { requestHash: "marker" });
		return Result.ok(input * 2);
	};
	const body: Body = options.body ?? defaultBody;
	const runNames: Array<string | undefined> = [];
	const idem = new Idempotent<Tx, undefined, number, number>({
		runner: fakeRunner(committed, runNames),
		store,
		body: (tx, ctx, input) => {
			bodyCalls.n += 1;
			return body(tx, ctx, input);
		},
		encode: (value) => ({ status: 201, body: { value } }),
		name: NAME,
	});
	return { committed, calls, bodyCalls, runNames, idem };
}

describe("Idempotent", () => {
	test("새 키는 본문을 한 번 실행하고 encode 결과를 응답으로 저장한다", async () => {
		const { committed, calls, bodyCalls, idem } = setup({});
		const out = await idem.handle(undefined, 5, SCOPE);
		expect(out).toEqual({
			ok: true,
			value: {
				replayed: false,
				value: 10,
				response: { status: 201, body: { value: 10 } },
			},
		});
		expect(bodyCalls.n).toBe(1);
		expect(calls.complete).toBe(1);
		expect(committed.has(MARKER)).toBe(true);
		expect(committed.get(slot(SCOPE))?.response).toEqual({
			status: 201,
			body: { value: 10 },
		});
	});

	test("handle 한 번은 실행기를 생성 시 받은 이름으로 부른다", async () => {
		const { runNames, idem } = setup({});
		await idem.handle(undefined, 5, SCOPE);
		expect(runNames).toEqual([NAME]);
	});

	test("같은 키·같은 해시의 재요청은 본문을 부르지 않고 저장된 응답을 재생한다", async () => {
		const { calls, bodyCalls, idem } = setup({});
		await idem.handle(undefined, 5, SCOPE);
		const again = await idem.handle(undefined, 99, SCOPE);
		expect(again).toEqual({
			ok: true,
			value: {
				replayed: true,
				response: { status: 201, body: { value: 10 } },
			},
		});
		expect(bodyCalls.n).toBe(1);
		expect(calls.complete).toBe(1);
	});

	test("같은 키에 해시가 다른 요청은 422 로 거절하고 본문을 부르지 않는다", async () => {
		const { bodyCalls, idem } = setup({});
		await idem.handle(undefined, 5, SCOPE);
		const out = await idem.handle(undefined, 5, {
			...SCOPE,
			requestHash: "h-2",
		});
		expect(out.ok).toBe(false);
		expect(!out.ok && out.error).toBeInstanceOf(IdempotencyKeyReuseError);
		expect(!out.ok && out.error.httpStatus).toBe(422);
		expect(bodyCalls.n).toBe(1);
	});

	test("처리 중인 같은 요청은 409 로 거절하고 본문을 부르지 않는다", async () => {
		const committed: Table = new Map([
			[slot(SCOPE), { requestHash: SCOPE.requestHash }],
		]);
		const { bodyCalls, idem } = setup({ committed });
		const out = await idem.handle(undefined, 5, SCOPE);
		expect(out.ok).toBe(false);
		expect(!out.ok && out.error).toBeInstanceOf(RequestInProgressError);
		expect(!out.ok && out.error.httpStatus).toBe(409);
		expect(bodyCalls.n).toBe(0);
	});

	test("본문이 Err 면 그 오류를 돌려주고 응답도 키도 남기지 않는다", async () => {
		const { committed, calls, bodyCalls, idem } = setup({
			body: async () => Result.err(new NotFoundError()),
		});
		const out = await idem.handle(undefined, 5, SCOPE);
		expect(out.ok).toBe(false);
		expect(!out.ok && out.error).toBeInstanceOf(NotFoundError);
		expect(bodyCalls.n).toBe(1);
		expect(calls.complete).toBe(0);
		expect(committed.size).toBe(0);
	});

	test("complete 가 던지면 Err 를 돌려주고 본문의 쓰기와 키를 모두 남기지 않는다", async () => {
		const { committed, bodyCalls, idem } = setup({ failComplete: true });
		const out = await idem.handle(undefined, 5, SCOPE);
		expect(out.ok).toBe(false);
		expect(!out.ok && out.error).toBeInstanceOf(TransientError);
		expect(bodyCalls.n).toBe(1);
		expect(committed.size).toBe(0);
		// 직접 작성(H): size 0 이 이미 보장해 이 줄만으로는 빨개지지 않는다 — 판별은 :145 에 있다
		// AI 수정(15-4): 주석 처리된 expect 를 지웠다 — 죽은 코드를 남기지 않는다. 위 주석(H)이 지운 단언의 이유를 설명한다.
		// 직접 작성 끝
	});
});
