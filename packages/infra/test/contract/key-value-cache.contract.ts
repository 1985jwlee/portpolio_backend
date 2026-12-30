// KeyValueCache 계약 스위트. 시험 파일이 아니다(이름에 .test 없음).
import { afterEach, describe, expect, jest, test } from "bun:test";
import {
	type KeyValueCache,
	TransientError,
	ValidationError,
} from "@pf/kernel";
import { FakeClock } from "@pf/testkit";

export type CoalescingCache = KeyValueCache<string> & {
	joinedCount(): number;
};

const OPTIONS = { timeoutMs: 1000 };

/** 빈 캐시에 같은 키 300건을 동시에 넣고 원본 호출 수와 받은 값을 돌려준다(SG-1). */
export async function loadConcurrently(
	cache: KeyValueCache<string>,
): Promise<{ loads: number; values: readonly string[] }> {
	let loads = 0;
	const gate = Promise.withResolvers<string>();
	const calls = Array.from({ length: 300 }, () =>
		cache.getOrLoad(
			"a",
			() => {
				loads += 1;
				return gate.promise;
			},
			OPTIONS,
		),
	);
	gate.resolve("v");
	return { loads, values: await Promise.all(calls) };
}

export function runKeyValueCacheContract(
	name: string,
	factory: (clock: FakeClock, capacity: number) => CoalescingCache,
): void {
	describe(`KeyValueCache 계약 — ${name}`, () => {
		test("set 한 값을 get 하고 없는 키는 undefined 다", () => {
			const cache = factory(new FakeClock(), 10);
			cache.set("a", "1", 1000);
			expect(cache.get("a")).toBe("1");
			expect(cache.get("none")).toBeUndefined();
		});

		test("TTL 경계 — ttlMs−1 은 살아 있고 ttlMs 에 만료한다", () => {
			const clock = new FakeClock();
			const cache = factory(clock, 10);
			cache.set("a", "1", 1000);
			clock.advance(999);
			expect(cache.get("a")).toBe("1");
			clock.advance(1);
			expect(cache.get("a")).toBeUndefined();
		});

		test("읽어도 TTL 이 늘지 않는다 — 만료 기준은 set 시각이다", () => {
			const clock = new FakeClock();
			const cache = factory(clock, 10);
			cache.set("a", "1", 1000);
			clock.advance(600);
			expect(cache.get("a")).toBe("1");
			clock.advance(400);
			expect(cache.get("a")).toBeUndefined();
		});

		test("같은 키를 다시 set 하면 값과 TTL 이 새로 시작한다", () => {
			const clock = new FakeClock();
			const cache = factory(clock, 10);
			cache.set("a", "1", 1000);
			clock.advance(900);
			cache.set("a", "2", 1000);
			clock.advance(900);
			expect(cache.get("a")).toBe("2");
		});

		test("용량을 넘기면 가장 오래 안 쓴 키를 버린다", () => {
			const cache = factory(new FakeClock(), 2);
			cache.set("a", "1", 1000);
			cache.set("b", "2", 1000);
			cache.set("c", "3", 1000);
			expect(cache.get("a")).toBeUndefined();
			expect(cache.get("b")).toBe("2");
			expect(cache.get("c")).toBe("3");
		});

		test("읽은 키는 최근 사용으로 쳐서 남긴다", () => {
			const cache = factory(new FakeClock(), 2);
			cache.set("a", "1", 1000);
			cache.set("b", "2", 1000);
			expect(cache.get("a")).toBe("1");
			cache.set("c", "3", 1000);
			expect(cache.get("b")).toBeUndefined();
			expect(cache.get("a")).toBe("1");
		});

		test("invalidate 는 그 키만 지우고 없는 키는 무시한다", () => {
			const cache = factory(new FakeClock(), 10);
			cache.set("a", "1", 1000);
			cache.set("b", "2", 1000);
			cache.invalidate("a");
			cache.invalidate("ghost");
			expect(cache.get("a")).toBeUndefined();
			expect(cache.get("b")).toBe("2");
		});
	});

	describe(`KeyValueCache getOrLoad 계약 — ${name}`, () => {
		const make = () => factory(new FakeClock(), 10);
		/** 호출 수를 세고, 호출마다 밖에서 끝낼 수 있는 원본. */
		const source = () => {
			const pending: PromiseWithResolvers<string>[] = [];
			const signals: AbortSignal[] = [];
			const load = (signal: AbortSignal) => {
				const gate = Promise.withResolvers<string>();
				pending.push(gate);
				signals.push(signal);
				return gate.promise;
			};
			return { pending, signals, load };
		};

		afterEach(() => {
			jest.useRealTimers();
		});

		test("동시 300 건은 원본을 한 번만 부른다 (SG-1)", async () => {
			const cache = make();
			const { loads, values } = await loadConcurrently(cache);
			expect(loads).toBe(1);
			expect(new Set(values)).toEqual(new Set(["v"]));
			expect(cache.joinedCount()).toBe(299);
		});

		test("끝난 읽기는 버리고 저장하지 않는다", async () => {
			const cache = make();
			let loads = 0;
			const load = async () => String(++loads);
			expect(await cache.getOrLoad("a", load, OPTIONS)).toBe("1");
			expect(cache.get("a")).toBeUndefined();
			expect(await cache.getOrLoad("a", load, OPTIONS)).toBe("2");
		});

		test("다른 키는 합치지 않는다", async () => {
			const cache = make();
			const { pending, load } = source();
			const a = cache.getOrLoad("a", load, OPTIONS);
			const b = cache.getOrLoad("b", load, OPTIONS);
			expect(pending).toHaveLength(2);
			pending[0]?.resolve("1");
			pending[1]?.resolve("2");
			expect(await Promise.all([a, b])).toEqual(["1", "2"]);
		});

		test("set 으로 저장한 값은 보지도 고치지도 않는다", async () => {
			const cache = make();
			cache.set("a", "stored", 1000);
			expect(await cache.getOrLoad("a", async () => "fresh", OPTIONS)).toBe(
				"fresh",
			);
			expect(cache.get("a")).toBe("stored");
		});

		test("무효화 뒤에는 새로 읽고, 옛 읽기의 정리가 새 읽기를 지우지 않는다", async () => {
			const cache = make();
			const { pending, load } = source();
			const a = cache.getOrLoad("a", load, OPTIONS);
			cache.invalidate("a");
			const b = cache.getOrLoad("a", load, OPTIONS);
			expect(pending).toHaveLength(2);
			pending[0]?.resolve("old");
			expect(await a).toBe("old");
			const c = cache.getOrLoad("a", load, OPTIONS);
			expect(pending).toHaveLength(2);
			pending[1]?.resolve("new");
			expect(await Promise.all([b, c])).toEqual(["new", "new"]);
		});

		test("원본이 거부하면 모두 같은 오류를 받고 다음 호출은 새로 읽는다", async () => {
			const cache = make();
			const { pending, load } = source();
			const calls = [
				cache.getOrLoad("a", load, OPTIONS),
				cache.getOrLoad("a", load, OPTIONS),
			];
			const failure = new Error("원본 실패");
			pending[0]?.reject(failure);
			for (const result of await Promise.allSettled(calls)) {
				expect(result).toEqual({ status: "rejected", reason: failure });
			}
			expect(await cache.getOrLoad("a", async () => "ok", OPTIONS)).toBe("ok");
		});

		test("원본이 동기로 던져도 다음 호출은 새로 읽는다", async () => {
			const cache = make();
			const failure = new Error("동기 실패");
			const first = cache.getOrLoad(
				"a",
				() => {
					throw failure;
				},
				OPTIONS,
			);
			await expect(first).rejects.toBe(failure);
			expect(await cache.getOrLoad("a", async () => "ok", OPTIONS)).toBe("ok");
		});

		test("timeoutMs 가 지나면 중단을 알리고 모두 TransientError 를 받는다", async () => {
			jest.useFakeTimers();
			const cache = make();
			const { pending, signals, load } = source();
			let settled = 0;
			const calls = [
				cache.getOrLoad("a", load, OPTIONS),
				cache.getOrLoad("a", load, OPTIONS),
			].map((call) =>
				call.catch((error: unknown) => {
					settled += 1;
					return error;
				}),
			);
			const flush = async () => {
				for (let i = 0; i < 10; i += 1) await null;
			};
			jest.advanceTimersByTime(999);
			await flush();
			expect(settled).toBe(0);
			expect(signals[0]?.aborted).toBe(false);
			jest.advanceTimersByTime(1);
			await flush();
			expect(settled).toBe(2);
			for (const error of await Promise.all(calls)) {
				expect(error).toBeInstanceOf(TransientError);
			}
			expect(signals[0]?.aborted).toBe(true);
			const next = cache.getOrLoad("a", load, OPTIONS);
			expect(pending).toHaveLength(2);
			// 늦게 실패한 옛 원본은 처리되지 않은 거부가 되지 않는다.
			pending[0]?.reject(new Error("늦은 실패"));
			pending[1]?.resolve("ok");
			expect(await next).toBe("ok");
		});

		// 직접 작성(H): 성공으로 끝난 읽기의 signal 은 timeoutMs 뒤에도 중단되지 않는다. 테스트코드 작성.
		test("성공으로 끝난 읽기의 signal 은 timeoutMs 뒤에도 중단되지 않는다", async () => {
			jest.useFakeTimers();
			const cache = make();
			const { pending, signals, load } = source();
			const call = cache.getOrLoad("a", load, OPTIONS);
			expect(pending.length).toBeGreaterThan(0);
			pending[0]?.resolve("v");
			const res = await call;
			expect(res).toBe("v");
			jest.advanceTimersByTime(OPTIONS.timeoutMs);
			// AI 수정: 원본이 한 번만 불렸다는 것까지 고정하려고 `toBeGreaterThan(0)` 을 `toHaveLength(1)` 로 바꿨다.
			expect(signals).toHaveLength(1);
			expect(signals[0]?.aborted).toBeFalse();
		});
		// 직접 작성 끝

		test("실패로 끝난 읽기의 signal 도 timeoutMs 뒤에 중단되지 않는다", async () => {
			jest.useFakeTimers();
			const cache = make();
			const { pending, signals, load } = source();
			const call = cache.getOrLoad("a", load, OPTIONS);
			const failure = new Error("원본 실패");
			pending[0]?.reject(failure);
			await expect(call).rejects.toBe(failure);
			jest.advanceTimersByTime(OPTIONS.timeoutMs);
			expect(signals).toHaveLength(1);
			expect(signals[0]?.aborted).toBeFalse();
		});

		test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
			"timeoutMs %p 은 ValidationError 이고 원본을 부르지 않는다",
			async (timeoutMs) => {
				const cache = make();
				const { pending, load } = source();
				await expect(cache.getOrLoad("a", load, { timeoutMs })).rejects.toThrow(
					ValidationError,
				);
				expect(pending).toHaveLength(0);
			},
		);

		test("타이머 상한(2^31-1ms)을 넘는 timeoutMs 는 곧바로 시간 초과가 되지 않는다", async () => {
			jest.useFakeTimers();
			const cache = make();
			const { pending, signals, load } = source();
			const call = cache.getOrLoad("a", load, { timeoutMs: 2 ** 31 });
			// 시간 초과로 거부돼도 아래 단언까지 가도록 결과를 값으로 받는다.
			const result = call.catch((error: unknown) => error);
			jest.advanceTimersByTime(1000);
			expect(signals[0]?.aborted).toBeFalse();
			pending[0]?.resolve("v");
			expect(await result).toBe("v");
		});
	});
}
