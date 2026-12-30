/** 만료 시간이 있는 키-값 캐시. 구현은 이 패키지 밖에 둔다. */
export interface KeyValueCache<V> {
	/** 없거나 만료됐으면 `undefined`. */
	get(key: string): V | undefined;
	/** `ttlMs` 가 지나면 만료된다. */
	set(key: string, value: V, ttlMs: number): void;
	/**
	 * 같은 키의 동시 읽기를 하나로 합친다.
	 *
	 * - 진행 중인 읽기가 있으면 그 결과를 함께 받는다. 끝나면 바로 버린다(보존 0초).
	 * - `set` 으로 넣은 값은 보지 않고, 결과를 저장하지도 않는다.
	 * - 합류한 호출의 `load` 와 `timeoutMs` 는 쓰이지 않는다. 먼저 온 호출의 것이 적용된다.
	 * - 합류한 호출은 모두 같은 값(같은 참조)을 받는다. 받은 값을 고치지 않는다.
	 * - 원본이 실패하면 기다리던 모두가 같은 오류를 받고, 다음 호출은 새로 읽는다.
	 * - `timeoutMs` 가 지나면 `signal` 이 중단되고 모두 `TransientError` 를 받는다.
	 *   원본이 `signal` 을 무시하면 옛 읽기는 뒤에서 계속 돈다.
	 * - 성공이든 실패든 제때 끝난 읽기의 `signal` 은 나중에도 중단되지 않는다.
	 * - `timeoutMs` 가 2^31-1 을 넘으면 2^31-1 로 다룬다.
	 * - `timeoutMs` 가 0 이하이거나 `NaN`·`Infinity` 면 `load` 를 부르지 않고 `ValidationError` 로 거부한다.
	 * - `invalidate` 뒤의 호출은 진행 중이던 읽기에 합류하지 않고 새로 읽는다.
	 *   무효화 전에 온 호출은 옛 읽기의 결과를 그대로 받는다.
	 * - 키에는 범위(`public` 또는 행위자)를 넣는다. 개인 값이 공개 키로 새지 않게 한다.
	 */
	getOrLoad(
		key: string,
		load: (signal: AbortSignal) => Promise<V>,
		options: { readonly timeoutMs: number },
	): Promise<V>;
	/** 키를 무효화한다. 없는 키는 무시한다. 진행 중인 읽기는 끊지 않고 잊는다. */
	invalidate(key: string): void;
}
