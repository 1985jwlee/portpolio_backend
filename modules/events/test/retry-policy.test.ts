import { describe, expect, test } from "bun:test";
import { RetryPolicy } from "../src/index";

const policy = new RetryPolicy({
	baseSeconds: 1,
	factor: 2,
	capSeconds: 300,
	maxAttempts: 12,
});

describe("RetryPolicy", () => {
	test("지연은 난수 × min(상한, 밑 × 배수^(시도-1)) 이다", () => {
		expect(policy.decide(1, true, 0.5)).toEqual({
			kind: "retry",
			delayMs: 500,
		});
		expect(policy.decide(4, true, 0.5)).toEqual({
			kind: "retry",
			delayMs: 4000,
		});
		expect(policy.decide(11, true, 0.5)).toEqual({
			kind: "retry",
			delayMs: 150_000,
		});
	});

	test("마지막 시도이거나 재시도 불가면 dead 다", () => {
		expect(policy.decide(11, true, 0).kind).toBe("retry");
		expect(policy.decide(12, true, 0).kind).toBe("dead");
		expect(policy.decide(1, false, 0).kind).toBe("dead");
	});
});
