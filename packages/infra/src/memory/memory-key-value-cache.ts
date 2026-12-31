// 메모리 키-값 캐시 — TTL 과 용량 상한(LRU). 인스턴스 간 무효화는 되지 않는다(F16 §10.2 한계).
// Map 의 삽입 순서를 최근성으로 쓴다: 읽거나 쓰면 맨 뒤로 옮기고, 넘치면 맨 앞(가장 오래 안 쓴 키)을 버린다.
import {
	type Clock,
	type KeyValueCache,
	TransientError,
	ValidationError,
} from "@pf/kernel";

type Entry<V> = {
	readonly value: V;
	readonly setAtMs: number;
	readonly ttlMs: number;
};

/** `setTimeout` 이 받는 가장 긴 지연(32비트). 넘는 값은 1ms 로 바뀐다. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

export class MemoryKeyValueCache<V> implements KeyValueCache<V> {
	readonly #clock: Clock;
	readonly #capacity: number;
	readonly #entries = new Map<string, Entry<V>>();
	// 상한을 두지 않는다 — 크기는 동시에 읽는 키의 수이고 `timeoutMs` 뒤에는 지워진다. 밀어내면 병합이 깨진다.
	readonly #inFlight = new Map<string, Promise<V>>();
	#joined = 0;

	constructor(clock: Clock, capacity: number) {
		if (!Number.isSafeInteger(capacity) || capacity < 1) {
			throw new ValidationError({
				message: "캐시 용량은 1 이상의 정수여야 한다",
				details: { capacity },
			});
		}
		this.#clock = clock;
		this.#capacity = capacity;
	}

	get(key: string): V | undefined {
		const entry = this.#entries.get(key);
		if (entry === undefined) {
			return undefined;
		}
		this.#entries.delete(key);
		// 경계: 정확히 ttlMs 가 지난 순간부터 만료다.
		if (this.#clock.now().getTime() - entry.setAtMs >= entry.ttlMs) {
			return undefined;
		}
		this.#entries.set(key, entry);
		return entry.value;
	}

	set(key: string, value: V, ttlMs: number): void {
		if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
			throw new ValidationError({
				message: "ttlMs 는 0 보다 큰 유한한 수여야 한다",
				details: { ttlMs },
			});
		}
		this.#entries.delete(key);
		this.#entries.set(key, {
			value,
			setAtMs: this.#clock.now().getTime(),
			ttlMs,
		});
		if (this.#entries.size > this.#capacity) {
			const oldest = this.#entries.keys().next();
			if (!oldest.done) {
				this.#entries.delete(oldest.value);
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

	/** 진행 중인 읽기에 합류한 횟수 — `pf_cache_requests_total{result="joined"}` 의 원천. */
	joinedCount(): number {
		return this.#joined;
	}

	invalidate(key: string): void {
		this.#entries.delete(key);
		this.#inFlight.delete(key);
	}
}
