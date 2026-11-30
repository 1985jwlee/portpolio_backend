import { Result, ValidationError } from "@pf/kernel";

const TOKEN_LENGTH = 43;
// 32바이트를 base64url(패딩 없음)로 쓴 길이·문자 집합이다.
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const MASK = "***";

/**
 * 쿠키로 오가는 세션 토큰 원문. 저장하지 않고 해시만 저장한다(F10 §3).
 *
 * `ValueObject` 를 상속하지 않는다 — 공개 `value` 필드가 있으면 `JSON.stringify`·`Bun.inspect` 로 원문이 샌다.
 * 원문을 꺼내는 길은 `reveal()` 하나이고, 호출자는 직렬화 순간(쿠키 헤더)에만 쓴다.
 */
export class RawSessionToken {
	readonly #value: string;

	private constructor(value: string) {
		this.#value = value;
	}

	/** 외부(쿠키) 입력이 지나는 경계다. 오류 details 에 입력 원문을 싣지 않는다. */
	static from(raw: unknown): Result<RawSessionToken, ValidationError> {
		if (typeof raw === "string" && TOKEN_PATTERN.test(raw)) {
			return Result.ok(new RawSessionToken(raw));
		}
		return Result.err(
			new ValidationError({
				message: "세션 토큰은 base64url 43자여야 한다",
				details: {
					expected: `base64url(${TOKEN_LENGTH})`,
					actualType: typeof raw,
					length: typeof raw === "string" ? raw.length : undefined,
				},
			}),
		);
	}

	/** 원문. 로그·오류·직렬화에 넣지 않는다. */
	reveal(): string {
		return this.#value;
	}

	toString(): string {
		return MASK;
	}

	toJSON(): string {
		return MASK;
	}

	equals(other: RawSessionToken): boolean {
		return other instanceof RawSessionToken && other.#value === this.#value;
	}
}
