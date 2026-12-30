// 보조 포트 4종의 시험 대역 — 운영 구현(`@pf/infra`)과 같은 계약 스위트를 통과하는 가장 단순한 구현이다.
// testkit 은 infra 를 임포트할 수 없어(순환, B5) 운영 구현과 코드를 나누지 않는다. 청소 같은 운영 방어는 두지 않고, 입력 검증은 계약 시험이 요구하는 것만 둔다.
// `Map.delete` 를 쓰므로 B11-write 제외 경로(`packages/testkit/src/`)에 있다(Q3).
import type {
	Clock,
	EventEnvelope,
	EventTransport,
	KeyValueCache,
	PresenceCounter,
	RateDecision,
	RateLimiter,
	RateRule,
	Receive,
	Subscription,
} from "@pf/kernel";
import { TransientError, ValidationError } from "@pf/kernel";

// 부동소수 오차 허용치(토큰 단위) — 운영 구현과 같은 경계 판정을 하게 한다.
const EPSILON = 1e-9;

type Settled = { readonly rule: RateRule; readonly tokens: number };

// 운영 구현과 같은 식 — 계약 시험의 리터럴이 두 구현에서 같아야 한다.
function waitMs(s: Settled): number {
	return Math.max(
		0,
		Math.ceil(((1 - s.tokens - EPSILON) * 1000) / s.rule.refillPerSecond),
	);
}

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

/** 토큰 버킷 대역. 버킷이 없으면 가득 찬 것으로 시작한다. 창마다 버킷이고 배열 위치가 창 위치다. */
export class FakeRateLimiter implements RateLimiter {
	readonly #clock: Clock;
	readonly #buckets = new Map<string, { tokens: number; atMs: number }[]>();

	constructor(clock: Clock) {
		this.#clock = clock;
	}

	// 읽기부터 기록까지 await 를 두지 않는다 — 동시 호출의 원자성(운영 구현과 같다).
	async hit(
		key: string,
		first: RateRule,
		...more: RateRule[]
	): Promise<RateDecision> {
		const rules = [first, ...more];
		const nowMs = this.#clock.now().getTime();
		const stored = this.#buckets.get(key);
		const refilled = rules.map((rule, i) => {
			const bucket = stored?.[i] ?? { tokens: rule.capacity, atMs: nowMs };
			const tokens = Math.min(
				rule.capacity,
				bucket.tokens + ((nowMs - bucket.atMs) * rule.refillPerSecond) / 1000,
			);
			return { rule, tokens };
		});
		const allowed = refilled.every((w) => w.tokens + EPSILON >= 1);
		const settled = refilled.map((w) => ({
			rule: w.rule,
			tokens: allowed ? Math.max(0, w.tokens - 1) : w.tokens,
		}));
		this.#buckets.set(
			key,
			settled.map((w) => ({ tokens: w.tokens, atMs: nowMs })),
		);

		const report = reportWindow(settled);
		if (allowed) {
			return { allowed: true, remaining: Math.floor(report.tokens) };
		}
		return {
			allowed: false,
			retryAfterMs: Math.max(...settled.map(waitMs)),
			limit: report.rule.capacity,
			remaining: Math.floor(report.tokens),
			resetMs: resetMsOf(report),
		};
	}
}

/** 연결 id 집합 대역. */
export class FakePresenceCounter implements PresenceCounter {
	readonly #connections = new Set<string>();

	join(connId: string): void {
		this.#connections.add(connId);
	}

	leave(connId: string): void {
		this.#connections.delete(connId);
	}

	count(): number {
		return this.#connections.size;
	}
}

/** `setTimeout` 이 받는 가장 긴 지연(32비트). 넘는 값은 1ms 로 바뀐다. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/** TTL·용량 상한(가장 오래 안 쓴 키 축출) 대역. 읽기도 최근성을 갱신한다. */
export class FakeKeyValueCache<V> implements KeyValueCache<V> {
	readonly #clock: Clock;
	readonly #capacity: number;
	readonly #entries = new Map<
		string,
		{ value: V; setAtMs: number; ttlMs: number }
	>();
	readonly #inFlight = new Map<string, Promise<V>>();
	#joined = 0;

	constructor(clock: Clock, capacity: number) {
		this.#clock = clock;
		this.#capacity = capacity;
	}

	get(key: string): V | undefined {
		const entry = this.#entries.get(key);
		if (entry === undefined) {
			return undefined;
		}
		this.#entries.delete(key);
		if (this.#clock.now().getTime() - entry.setAtMs >= entry.ttlMs) {
			return undefined;
		}
		this.#entries.set(key, entry);
		return entry.value;
	}

	set(key: string, value: V, ttlMs: number): void {
		this.#entries.delete(key);
		this.#entries.set(key, {
			value,
			setAtMs: this.#clock.now().getTime(),
			ttlMs,
		});
		if (this.#entries.size > this.#capacity) {
			const [oldest] = this.#entries.keys();
			if (oldest !== undefined) {
				this.#entries.delete(oldest);
			}
		}
	}

	getOrLoad(
		key: string,
		load: (signal: AbortSignal) => Promise<V>,
		{ timeoutMs }: { readonly timeoutMs: number },
	): Promise<V> {
		if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
			return Promise.reject(
				new ValidationError({
					message: "timeoutMs 는 0 보다 큰 유한한 수여야 한다",
					details: { timeoutMs },
				}),
			);
		}
		// 조회부터 등록까지 `await` 가 없어야 한다 — 틈이 생기면 원본을 두 번 부른다.
		const running = this.#inFlight.get(key);
		if (running !== undefined) {
			this.#joined += 1;
			return running;
		}
		// 직접 작성(H): 원본 읽기 시간 초과.
		const abctrl = new AbortController();
		const { signal } = abctrl;
		// AI 수정: 지연을 타이머 상한으로 자른다(넘으면 setTimeout 이 1ms 로 바꾼다). 메시지 띄어쓰기를 맞추고 Biome 형식으로 줄을 나눴다.
		const timer = setTimeout(
			() =>
				abctrl.abort(new DOMException("원본 읽기 시간 초과", "TimeoutError")),
			Math.min(timeoutMs, MAX_TIMER_DELAY_MS),
		);
		// 직접 작성 끝
		const timedOut = new Promise<never>((_resolve, reject) => {
			signal.addEventListener("abort", () => {
				reject(
					new TransientError({
						message: "원본 읽기가 시간 제한을 넘었다",
						details: { timeoutMs },
						cause: signal.reason,
					}),
				);
			});
		});

		// `Promise.try` — 원본이 동기로 던져도 정리가 등록보다 먼저 돌지 않는다.
		const flight: Promise<V> = Promise.race([
			Promise.try(() => load(signal)),
			timedOut,
		]).finally(() => {
			// 직접 작성(H): 예약한 타이머 취소
			clearTimeout(timer);
			// 직접 작성 끝
			// 무효화 뒤에 새로 등록된 읽기는 지우지 않는다.
			if (this.#inFlight.get(key) === flight) {
				this.#inFlight.delete(key);
			}
		});
		this.#inFlight.set(key, flight);
		return flight;
	}

	joinedCount(): number {
		return this.#joined;
	}

	invalidate(key: string): void {
		this.#entries.delete(key);
		this.#inFlight.delete(key);
	}
}

/** 같은 프로세스 안에서 구독자에게 순서대로 넘기는 전달 대역. `tx` 는 해석하지 않고 그대로 넘긴다. */
export class InMemoryEventTransport<Tx> implements EventTransport<Tx> {
	readonly #subscribers = new Map<string, { readonly receive: Receive<Tx> }>();

	subscribe(consumer: string, receive: Receive<Tx>): Subscription {
		if (this.#subscribers.has(consumer)) {
			throw new ValidationError({
				message: "같은 consumer 이름으로 이미 구독 중이다",
				details: { consumer },
			});
		}
		const entry = { receive };
		this.#subscribers.set(consumer, entry);
		return {
			close: () => {
				// 같은 이름으로 다시 등록된 뒤의 늦은 close 가 남의 등록을 지우지 않게 한다.
				if (this.#subscribers.get(consumer) === entry) {
					this.#subscribers.delete(consumer);
				}
			},
		};
	}

	async publish(envelopes: readonly EventEnvelope[], tx: Tx): Promise<void> {
		for (const entry of [...this.#subscribers.values()]) {
			for (const envelope of envelopes) {
				await entry.receive(envelope, tx);
			}
		}
	}
}
