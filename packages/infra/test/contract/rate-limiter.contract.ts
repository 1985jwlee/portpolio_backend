// RateLimiter 계약 스위트(F16 PortContractSuite) — 어댑터 팩토리를 받아 같은 시험을 돌린다. 시험 파일이 아니다(이름에 .test 없음).
import { describe, expect, test } from "bun:test";
import type { RateLimiter, RateRule } from "@pf/kernel";
import { FakeClock } from "@pf/testkit";

const RULE: RateRule = { capacity: 3, refillPerSecond: 1 };

export function runRateLimiterContract(
	name: string,
	factory: (clock: FakeClock) => RateLimiter,
): void {
	describe(`RateLimiter 계약 — ${name}`, () => {
		test("N 번째까지 허용하고 N+1 번째는 거절한다(남은 수·재시도 시간 포함)", async () => {
			const limiter = factory(new FakeClock());
			expect(await limiter.hit("k", RULE)).toEqual({
				allowed: true,
				remaining: 2,
			});
			expect(await limiter.hit("k", RULE)).toEqual({
				allowed: true,
				remaining: 1,
			});
			expect(await limiter.hit("k", RULE)).toEqual({
				allowed: true,
				remaining: 0,
			});
			expect(await limiter.hit("k", RULE)).toEqual({
				allowed: false,
				retryAfterMs: 1000,
				limit: 3,
				remaining: 0,
				resetMs: 3000,
			});
		});

		test("정확히 토큰 하나 분량이 지나야 다시 허용한다 — 1ms 모자라면 거절", async () => {
			const clock = new FakeClock();
			const limiter = factory(clock);
			for (let i = 0; i < 3; i += 1) {
				await limiter.hit("k", RULE);
			}
			clock.advance(999);
			expect(await limiter.hit("k", RULE)).toEqual({
				allowed: false,
				retryAfterMs: 1,
				limit: 3,
				remaining: 0,
				resetMs: 2001,
			});
			clock.advance(1);
			expect(await limiter.hit("k", RULE)).toEqual({
				allowed: true,
				remaining: 0,
			});
		});

		test("resetMs 는 부동소수 오차로 1ms 부풀지 않는다", async () => {
			const clock = new FakeClock();
			const limiter = factory(clock);
			for (let i = 0; i < 3; i += 1) {
				await limiter.hit("k", RULE);
			}
			// 토큰 0.236 — EPSILON 없이 올림하면 (3 - 0.236) * 1000 이 2764 를 넘어 2765 가 된다.
			clock.advance(236);
			expect(await limiter.hit("k", RULE)).toEqual({
				allowed: false,
				retryAfterMs: 764,
				limit: 3,
				remaining: 0,
				resetMs: 2764,
			});
		});

		test("거절된 호출 사이에도 소수 토큰은 쌓인다", async () => {
			const clock = new FakeClock();
			const limiter = factory(clock);
			const rule: RateRule = { capacity: 1, refillPerSecond: 2 };
			expect((await limiter.hit("k", rule)).allowed).toBe(true);
			clock.advance(250);
			expect(await limiter.hit("k", rule)).toEqual({
				allowed: false,
				retryAfterMs: 250,
				limit: 1,
				remaining: 0,
				resetMs: 250,
			});
			clock.advance(250);
			expect((await limiter.hit("k", rule)).allowed).toBe(true);
		});

		test("오래 비워 둬도 capacity 를 넘겨 쌓이지 않는다", async () => {
			const clock = new FakeClock();
			const limiter = factory(clock);
			await limiter.hit("k", RULE);
			clock.advance(3_600_000);
			for (let i = 0; i < 3; i += 1) {
				expect((await limiter.hit("k", RULE)).allowed).toBe(true);
			}
			expect((await limiter.hit("k", RULE)).allowed).toBe(false);
		});

		test("키는 서로 격리된다", async () => {
			const limiter = factory(new FakeClock());
			for (let i = 0; i < 3; i += 1) {
				await limiter.hit("a", RULE);
			}
			expect((await limiter.hit("a", RULE)).allowed).toBe(false);
			expect(await limiter.hit("b", RULE)).toEqual({
				allowed: true,
				remaining: 2,
			});
		});

		describe("다중 창", () => {
			const SHORT: RateRule = { capacity: 3, refillPerSecond: 1 };
			const LONG: RateRule = { capacity: 2, refillPerSecond: 0.5 };

			test("P2 모든 창이 열려 있으면 허용하고 모든 창에서 1개씩 쓴다", async () => {
				const limiter = factory(new FakeClock());
				// 보고 창은 비율이 가장 작은 LONG(1/2) — SHORT 는 2/3.
				expect(await limiter.hit("k", SHORT, LONG)).toEqual({
					allowed: true,
					remaining: 1,
				});
				// 둘째: SHORT 1/3, LONG 0/2 → LONG 의 0.
				expect(await limiter.hit("k", SHORT, LONG)).toEqual({
					allowed: true,
					remaining: 0,
				});
			});

			test("P3 한 창만 막혀도 거절한다", async () => {
				const limiter = factory(new FakeClock());
				await limiter.hit("k", SHORT, LONG);
				await limiter.hit("k", SHORT, LONG);
				const decision = await limiter.hit("k", SHORT, LONG);
				expect(decision.allowed).toBe(false);
			});

			test("P4 거절은 어느 창도 쓰지 않는다", async () => {
				const clock = new FakeClock();
				const limiter = factory(clock);
				await limiter.hit("k", SHORT, LONG);
				await limiter.hit("k", SHORT, LONG);
				// LONG 이 막혀 거절 — SHORT 는 1 이 남아 있어야 한다.
				expect((await limiter.hit("k", SHORT, LONG)).allowed).toBe(false);
				// SHORT 만으로 같은 키를 부르면(위치 0) 거절 전과 같은 남은 수 1 → 허용 뒤 0.
				expect(await limiter.hit("k", SHORT)).toEqual({
					allowed: true,
					remaining: 0,
				});
			});

			test("P5 거절의 retryAfterMs 는 막힌 창들의 최댓값이다", async () => {
				const limiter = factory(new FakeClock());
				const a: RateRule = { capacity: 1, refillPerSecond: 1 };
				const b: RateRule = { capacity: 1, refillPerSecond: 0.5 };
				await limiter.hit("k", a, b);
				const decision = await limiter.hit("k", a, b);
				expect(decision).toMatchObject({ allowed: false, retryAfterMs: 2000 });
			});

			test("P6a 보고 창은 소수 토큰이 아니라 floor(토큰)/capacity 로 고른다", async () => {
				const clock = new FakeClock();
				const limiter = factory(clock);
				const a: RateRule = { capacity: 1, refillPerSecond: 1 };
				const b: RateRule = { capacity: 10, refillPerSecond: 0.0001 };
				for (let i = 0; i < 9; i += 1) {
					expect((await limiter.hit("k", a, b)).allowed).toBe(true);
					clock.advance(i === 8 ? 500 : 1000);
				}
				// A 0.5(막힘), B 약 1.00085(열림) → A 보고.
				expect(await limiter.hit("k", a, b)).toEqual({
					allowed: false,
					retryAfterMs: 500,
					limit: 1,
					remaining: 0,
					resetMs: 500,
				});
			});

			test("P6b 막힌 창이 동률이면 대기가 긴 창을 보고한다", async () => {
				const limiter = factory(new FakeClock());
				const a: RateRule = { capacity: 1, refillPerSecond: 1 };
				const c: RateRule = { capacity: 1, refillPerSecond: 0.5 };
				await limiter.hit("k", a, c);
				expect(await limiter.hit("k", a, c)).toEqual({
					allowed: false,
					retryAfterMs: 2000,
					limit: 1,
					remaining: 0,
					resetMs: 2000,
				});
			});

			test("P6c 완전 동률이면 앞선 창을 보고한다", async () => {
				const limiter = factory(new FakeClock());
				const a: RateRule = { capacity: 1, refillPerSecond: 1 };
				const same: RateRule = { capacity: 1, refillPerSecond: 1 };
				await limiter.hit("k", a, same);
				expect(await limiter.hit("k", a, same)).toEqual({
					allowed: false,
					retryAfterMs: 1000,
					limit: 1,
					remaining: 0,
					resetMs: 1000,
				});
			});

			test("P7 동시 호출에도 허용은 capacity 를 넘지 않는다", async () => {
				const one = factory(new FakeClock());
				const results = await Promise.all(
					Array.from({ length: 5 }, () =>
						one.hit("k", { capacity: 3, refillPerSecond: 0.001 }),
					),
				);
				expect(results.filter((r) => r.allowed)).toHaveLength(3);
				const two = factory(new FakeClock());
				const both = await Promise.all(
					Array.from({ length: 5 }, () =>
						two.hit(
							"k",
							{ capacity: 3, refillPerSecond: 0.001 },
							{ capacity: 2, refillPerSecond: 0.001 },
						),
					),
				);
				expect(both.filter((r) => r.allowed)).toHaveLength(2);
			});

			test("P8 거절은 언제나 remaining 0 이고 resetMs >= retryAfterMs 다", async () => {
				const clock = new FakeClock();
				const limiter = factory(clock);
				const rules: RateRule[] = [SHORT, LONG];
				for (let i = 0; i < 12; i += 1) {
					const decision = await limiter.hit(
						"k",
						...(rules as [RateRule, RateRule]),
					);
					if (!decision.allowed) {
						expect(decision.remaining).toBe(0);
						expect(decision.resetMs).toBeGreaterThanOrEqual(
							decision.retryAfterMs,
						);
					}
					clock.advance(300);
				}
			});
		});
	});
}
