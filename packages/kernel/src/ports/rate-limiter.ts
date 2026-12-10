/** 한도 규칙 — 버킷 크기와 초당 보충량. */
export type RateRule = {
	/** 버킷이 담는 최대 토큰 수. 1 이상. */
	readonly capacity: number;
	/** 초당 보충하는 토큰 수. 0 초과. */
	readonly refillPerSecond: number;
};

/**
 * 판정 결과. 거절이면 보고 창(아래 `hit` 참고) 기준의 값을 싣는다.
 * 거절의 불변식: `remaining` 은 0, `retryAfterMs` 는 막힌 창들의 대기 시간 최댓값, `resetMs >= retryAfterMs`.
 */
export type RateDecision =
	| { readonly allowed: true; readonly remaining: number }
	| {
			readonly allowed: false;
			/** 다음 한 건이 통과할 때까지의 대기(ms). */
			readonly retryAfterMs: number;
			/** 보고 창의 capacity. */
			readonly limit: number;
			/** 보고 창의 남은 토큰(내림). */
			readonly remaining: number;
			/** 보고 창이 가득 찰 때까지(ms). */
			readonly resetMs: number;
	  };

/** 키별 속도 제한. 구현은 이 패키지 밖에 둔다. */
export interface RateLimiter {
	/**
	 * 키의 토큰 하나를 쓰려 한다. 규칙이 잘못됐으면 `ValidationError` 를 던진다.
	 *
	 * 창(규칙)마다 별도 버킷이고 버킷은 (키, 인자 위치)로 식별한다 — 같은 키에는 같은 창 목록을 쓰는 것이 호출자 책임이다.
	 * 모든 창에 토큰이 1개 이상이면 허용하고 모든 창에서 1개씩 쓴다. 하나라도 모자라면 거절하고 어느 창도 쓰지 않는다.
	 *
	 * 보고 창 = 판정 뒤 `floor(토큰) / capacity` 가 가장 작은 창. 같으면 토큰 1개가 될 때까지 대기가 가장 긴 창, 그래도 같으면 인자 순서가 앞선 창.
	 * 허용의 `remaining` 은 보고 창의 남은 토큰이다. 창이 하나면 그 창이 보고 창이다.
	 *
	 * 원자성: 한 프로세스 안에서 같은 키의 판정과 기록은 다른 호출과 섞이지 않는다.
	 * 장애 거동: 던지는 것은 규칙 오류(`ValidationError`)뿐이다. 저장소 장애는 어댑터가 허용 결정을 돌려주며 처리한다(ADR-024 fail-open) — 호출자는 예외를 잡지 않는다.
	 */
	hit(key: string, first: RateRule, ...more: RateRule[]): Promise<RateDecision>;
}
