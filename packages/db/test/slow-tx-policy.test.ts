// 느린 트랜잭션 판정(L2) — 경계값 하나만 본다. 실제 지속 시간 측정과 warn 호출은 integration/unit-of-work.test.ts 가 본다.
import { describe, expect, test } from "bun:test";
import { isSlowTx, SLOW_TX_THRESHOLD_MS } from "../src/unit-of-work.ts";

describe("isSlowTx — 1초 넘는 tx(엄격 초과)", () => {
	test("임계값 정확히는 느리지 않고 1ms 넘으면 느리다", () => {
		expect(SLOW_TX_THRESHOLD_MS).toBe(1000);
		expect(isSlowTx(1000)).toBe(false);
		expect(isSlowTx(1000.001)).toBe(true);
		expect(isSlowTx(0)).toBe(false);
	});
});
