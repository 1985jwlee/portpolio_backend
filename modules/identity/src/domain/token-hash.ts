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
	// AI 수정: 매개변수를 unknown 으로 받는다. DB 드라이버 등 외부 값이 지나는 경계라 타입 선언을 믿지 않고 instanceof 로 확인한다 (/check high 지적 🟡 1)
	static from(b: unknown): Result<TokenHash, ValidationError> {
		// AI 수정: null·undefined 분기와 길이 분기를 하나의 성공 조건으로 합쳤다. 성공 경로는 복사본을 보관하는 기존 동작 그대로다
		if (b instanceof Uint8Array && b.length === TOKENHASH_LENGTH) {
			return Result.ok(new TokenHash(new Uint8Array(b)));
		}

		// AI 수정: 실패 경로를 하나로 모으고 details 를 입력의 실제 모습으로 채운다. 옛 값은 typesof 가 항상 "Function"(static 안의 this 는 클래스)이고, 길이 32 인 비 Uint8Array 가 {length:32, expected:32} 로 나와 모순이었다. length 는 Uint8Array 일 때만 싣는다
		const constructorName =
			b === null || b === undefined
				? undefined
				: (b as { constructor?: { name?: string } }).constructor?.name;
		return Result.err(
			new ValidationError({
				message: "TokenHash 는 32바이트여야 한다",
				details: {
					expected: `Uint8Array(${TOKENHASH_LENGTH})`,
					actualType: b === null ? "null" : typeof b,
					constructorName,
					length: b instanceof Uint8Array ? b.length : undefined,
				},
			}),
		);
	}
	// 직접 작성 끝

	// 직접 작성(H): 바이트 단위 값 비교 — 기본 equals 는 Object.is 라 같은 바이트의 두 배열이 다르다고 나온다
	// AI 수정: 매개변수 타입을 부모(ValueObject<T>.equals, T=Readonly<Uint8Array>)와 같은 ValueObject<Readonly<Uint8Array>> 로 맞췄다. 부모 시그니처와 어긋난 채 덮어쓰고 있었고 본문·동작은 그대로다
	override equals(other: ValueObject<Readonly<Uint8Array>>): boolean {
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
	// AI 수정: 반환 타입을 Uint8Array<ArrayBuffer> 로 좁혔다. 표기를 더한 b187759 에서 추론되던 Uint8Array<ArrayBuffer> 가 Uint8Array<ArrayBufferLike> 로 넓어져 crypto.subtle.digest 같은 BufferSource 인자에 못 넘기게 됐다. 구현이 항상 new Uint8Array(...) 복사본이라 ArrayBuffer 기반이라는 보장은 참이다
	toBytes(): Uint8Array<ArrayBuffer> {
		return new Uint8Array(this.value);
	}
	// 직접 작성 끝
}
