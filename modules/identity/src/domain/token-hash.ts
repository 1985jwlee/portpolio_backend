import { Result, ValidationError, ValueObject } from "@pf/kernel";

const TOKENHASH_LENGTH = 32;

//이 클래스의 value 는 읽기 전용으로 fill·set·reverse 등을 사용하면 안된다.
export class TokenHash extends ValueObject<Readonly<Uint8Array>> {
	// 직접 작성(H): 생성을 from 으로만 열기 위해 생성자를 protected 로 둔다
	protected constructor(b: Uint8Array) {
		super(b);
	}
	// 직접 작성 끝

	// 직접 작성(H): 외부 바이트를 검증해 TokenHash 를 만드는 유일한 입구 — 32바이트가 아니면 Err
	static from(b: Uint8Array): Result<TokenHash, ValidationError> {
		if (b === undefined || b === null) {
			return Result.err(
				new ValidationError({
					message: "TokenHash 는 32바이트여야 한다",
					details: {
						typesof: typeof b,
						expected: typeof Uint8Array,
					},
				}),
			);
		}
		if (b instanceof Uint8Array) {
			if (b.length === TOKENHASH_LENGTH) {
				const tokenhash = new TokenHash(new Uint8Array(b));
				return Result.ok(tokenhash);
			}
		}

		return Result.err(
			new ValidationError({
				message: "TokenHash 는 32바이트여야 한다",
				details: {
					length: b.length,
					expected: TOKENHASH_LENGTH,
					typesof: TokenHash.constructor.name,
				},
			}),
		);
	}
	// 직접 작성 끝

	// 직접 작성(H): 바이트 단위 값 비교 — 기본 equals 는 Object.is 라 같은 바이트의 두 배열이 다르다고 나온다
	override equals(other: ValueObject<Uint8Array<ArrayBufferLike>>): boolean {
		if (other.constructor !== this.constructor) return false;
		if (Object.is(this.value, other.value)) return true;
		if (this.value.length !== other.value.length) return false;
		for (let i = 0; i < this.value.length; ++i) {
			if (this.value.at(i) !== other.value.at(i)) return false;
		}
		return true;
	}
	// 직접 작성 끝

	// 직접 작성(H): 내부 바이트를 바꾸지 못하도록 복사본을 돌려준다
	toBytes() {
		return new Uint8Array(this.value);
	}
	// 직접 작성 끝
}
