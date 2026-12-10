// 메모리 속도 제한 — 키별 토큰 버킷. 레플리카 간 한도는 공유되지 않는다(F16 §10.2 한계).
// 시각은 주입한 Clock 에서만 읽는다 — 시험이 기다리지 않고 시계를 옮긴다.
import {
	type Clock,
	type RateDecision,
	type RateLimiter,
	type RateRule,
	ValidationError,
} from "@pf/kernel";

type Bucket = {
	// 소수 토큰을 그대로 둔다 — 반올림하면 보충이 쌓이지 않는다.
	readonly tokens: number;
	// 이 시각에 tokens 를 계산했다. 이후 경과분만큼 보충한다.
	readonly updatedMs: number;
	// 이 시각이면 가득 찬다 — 가득 찬 버킷은 없는 버킷과 같아서 지워도 된다.
	readonly fullAtMs: number;
};

// 부동소수 오차 허용치(토큰 단위) — 정확히 토큰 하나 분량이 지난 경계가 0.9999999999999999 로 계산돼 거절되거나
// 재시도 시간이 1ms 부풀지 않게 한다.
const EPSILON = 1e-9;

// 호출 N 번마다 한 번 청소한다. 매 호출 훑으면 키가 많을 때 호출마다 O(키 수)가 든다.
const SWEEP_EVERY_HITS = 256;

// 판정 뒤 창 하나의 상태 — 보고 창을 고를 때 쓴다.
type Settled = { readonly rule: RateRule; readonly tokens: number };

// 토큰 1개가 될 때까지의 대기(ms). EPSILON 으로 열린 창은 음수가 되므로 0 으로 자른다.
function waitMs(s: Settled): number {
	return Math.max(
		0,
		Math.ceil(((1 - s.tokens - EPSILON) * 1000) / s.rule.refillPerSecond),
	);
}

// 가득 찰 때까지의 시간(ms). EPSILON 을 빼고 올려 부동소수 오차로 1ms 부풀지 않게 한다.
function resetMsOf(s: Settled): number {
	return Math.max(
		0,
		Math.ceil(
			((s.rule.capacity - s.tokens - EPSILON) * 1000) / s.rule.refillPerSecond,
		),
	);
}

// 보고 창 — 남은 비율이 가장 작은 창, 같으면 대기가 가장 긴 창, 그래도 같으면 앞선 창.
function reportWindow(windows: readonly Settled[]): Settled {
	let best = windows[0] as Settled;
	for (const w of windows) {
		const ratio = Math.floor(w.tokens) / w.rule.capacity;
		const bestRatio = Math.floor(best.tokens) / best.rule.capacity;
		if (
			ratio < bestRatio ||
			(ratio === bestRatio && waitMs(w) > waitMs(best))
		) {
			best = w;
		}
	}
	return best;
}

function validate(rule: RateRule): void {
	if (!(Number.isFinite(rule.capacity) && rule.capacity >= 1)) {
		throw new ValidationError({
			message: "RateRule.capacity 는 1 이상의 유한한 수여야 한다",
			details: { capacity: rule.capacity },
		});
	}
	if (!(Number.isFinite(rule.refillPerSecond) && rule.refillPerSecond > 0)) {
		throw new ValidationError({
			message: "RateRule.refillPerSecond 는 0 보다 큰 유한한 수여야 한다",
			details: { refillPerSecond: rule.refillPerSecond },
		});
	}
}

export class MemoryRateLimiter implements RateLimiter {
	readonly #clock: Clock;
	// 값의 배열 위치가 창 위치다.
	readonly #buckets = new Map<string, readonly Bucket[]>();
	#hitsSinceSweep = 0;

	constructor(clock: Clock) {
		this.#clock = clock;
	}

	/** 지금 들고 있는 키 수 — 청소 시험이 본다. */
	get trackedKeys(): number {
		return this.#buckets.size;
	}

	// 읽기(#buckets.get)부터 기록(#buckets.set)까지 await 를 두지 않는다 — 한 번의 동기 구간에서 끝나는 것이 같은 프로세스 안 동시 호출의 원자성이다.
	async hit(
		key: string,
		first: RateRule,
		...more: RateRule[]
	): Promise<RateDecision> {
		const rules = [first, ...more];
		for (const rule of rules) {
			validate(rule);
		}
		const clockMs = this.#clock.now().getTime();
		this.#sweepSometimes(clockMs);

		const stored = this.#buckets.get(key);
		// 저장된 배열이 이번 창 수보다 짧으면 없는 자리는 가득 찬 버킷으로 시작하고, 길면 남는 자리는 버린다.
		const refilled = rules.map((rule, i) => {
			const bucket = stored?.[i];
			// 시계가 뒤로 가도 기준 시각은 뒤로 물리지 않는다 — 물리면 이미 센 시간을 시계가 되돌아올 때 한 번 더 보충한다.
			const nowMs =
				bucket === undefined ? clockMs : Math.max(clockMs, bucket.updatedMs);
			// 버킷이 없으면 가득 찬 버킷이다.
			const tokens =
				bucket === undefined
					? rule.capacity
					: Math.min(
							rule.capacity,
							bucket.tokens +
								((nowMs - bucket.updatedMs) * rule.refillPerSecond) / 1000,
						);
			return { rule, nowMs, tokens };
		});

		const allowed = refilled.every((w) => w.tokens + EPSILON >= 1);
		const settled = refilled.map((w) => ({
			rule: w.rule,
			nowMs: w.nowMs,
			tokens: allowed ? Math.max(0, w.tokens - 1) : w.tokens,
		}));
		this.#buckets.set(
			key,
			settled.map((w) => ({
				tokens: w.tokens,
				updatedMs: w.nowMs,
				fullAtMs: w.nowMs + resetMsOf(w),
			})),
		);

		const report = reportWindow(settled);
		if (allowed) {
			return { allowed: true, remaining: Math.floor(report.tokens) };
		}
		return {
			allowed: false,
			// 막힌 창들의 최댓값 — 열린 창의 대기는 0 이라 모든 창의 최댓값과 같다.
			retryAfterMs: Math.max(...settled.map(waitMs)),
			limit: report.rule.capacity,
			remaining: Math.floor(report.tokens),
			resetMs: resetMsOf(report),
		};
	}

	#sweepSometimes(nowMs: number): void {
		this.#hitsSinceSweep += 1;
		if (this.#hitsSinceSweep < SWEEP_EVERY_HITS) {
			return;
		}
		this.#hitsSinceSweep = 0;
		for (const [key, buckets] of this.#buckets) {
			if (buckets.every((bucket) => bucket.fullAtMs <= nowMs)) {
				this.#buckets.delete(key);
			}
		}
	}
}
