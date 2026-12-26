// 실패한 메시지를 다시 시도할지와 얼마 뒤에 할지를 정한다(B2 — 난수는 인자로 받는다).

export type RetryDecision =
	| { readonly kind: "retry"; readonly delayMs: number }
	| { readonly kind: "dead" };

export type RetrySettings = {
	readonly baseSeconds: number;
	readonly factor: number;
	readonly capSeconds: number;
	readonly maxAttempts: number;
};

export class RetryPolicy {
	readonly #settings: RetrySettings;

	constructor(settings: RetrySettings) {
		this.#settings = settings;
	}

	/** `attempts` 는 방금 실패한 시도까지의 횟수, `random` 은 [0, 1) 이다. 지연은 상한 안에서 고르게 흩뿌린다. */
	decide(attempts: number, retryable: boolean, random: number): RetryDecision {
		const { baseSeconds, factor, capSeconds, maxAttempts } = this.#settings;
		if (!retryable || attempts >= maxAttempts) {
			return { kind: "dead" };
		}
		const ceiling = Math.min(
			capSeconds,
			baseSeconds * factor ** (attempts - 1),
		);
		return { kind: "retry", delayMs: Math.round(random * ceiling * 1000) };
	}
}
