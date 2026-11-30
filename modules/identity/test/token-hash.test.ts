import { describe, expect, test } from "bun:test";
import { ValueObject } from "@pf/kernel";
import { TokenHash } from "../src";

// AI 작성: 시험 도우미 hashOf(성공을 가정하고 값을 꺼낸다)·failureOf(실패를 가정하고 details 를 꺼낸다)·FromFailure(details 모양). ValidationError.details 가 unknown 이라 나던 TS2339 와 시험마다 반복되던 ok 확인·if 블록을 없애려고 AI 가 제안한 코드다
type FromFailure = {
	expected?: string;
	actualType?: string;
	constructorName?: string;
	length?: number;
};
const hashOf = (bytes: Uint8Array): TokenHash => {
	const r = TokenHash.from(bytes);
	if (!r.ok) throw new Error("성공이어야 한다");
	return r.value;
};
const failureOf = (input: unknown): FromFailure => {
	const r = TokenHash.from(input);
	if (r.ok) throw new Error("실패해야 한다");
	return r.error.details as FromFailure;
};

// 직접 작성(H)
// AI 수정: 이유 보충 — 여는 줄에 한 줄 이유가 없어 describe 제목에서 읽어 적는다(AI 추정): TokenHash.from 의 입력 검증·복사 격리를 확인하는 시험 블록
describe("TokenHash.from 동작 검증", () => {
	test("32바이트 Uint8Array → ok, 보관값 길이 32", () => {
		const array = new Uint8Array(32);
		const result = TokenHash.from(array);
		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error("성공이어야 한다");
		const hash = result.value;
		//토큰해시 길이는 32로 고정한다. 값을 가져오지는 않는다.
		expect(hash.value.length).toBe(32);
	});
	// AI 수정: 길이 0·31·33 시험을 더했다. from 의 길이 검사를 지워도 통과하던 변이가 생존했기 때문이다
	test.each([0, 31, 33])("길이 %i → Err, details 에 실제 길이", (n) => {
		expect(failureOf(new Uint8Array(n))).toEqual({
			expected: "Uint8Array(32)",
			actualType: "object",
			constructorName: "Uint8Array",
			length: n,
		});
	});
	test("복사 격리: from 뒤에 원본 src[0] = 99로 바꿔도 value[0]이 그대로", () => {
		const array = new Uint8Array(32);
		const result = TokenHash.from(array);
		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error("성공이어야 한다");
		const hash = result.value;
		expect(hash.value.length).toBe(32);
		array[0] = 99;
		expect(hash.value[0]).toBe(0);
	});
	// AI 수정: 아래 subarray 뷰·Buffer 두 시험이 옛 "Buffer·subarray → ok" 시험을 대신한다. 전부 0 인 배열이라 오프셋을 잘못 복사해도 내용이 같아 변이가 생존했으므로 0 이 아닌 값(11·42)과 byteOffset 0 을 단언한다
	test("subarray 뷰 → 뷰 범위만 복사, byteOffset 0", () => {
		const src = Uint8Array.from({ length: 64 }, (_, i) => i + 1);
		const hash = hashOf(src.subarray(10, 42));
		expect(hash.value[0]).toBe(11);
		expect(hash.value[31]).toBe(42);
		expect(hash.value.byteOffset).toBe(0);
		expect(hash.value.byteLength).toBe(32);
	});
	test("Buffer → ok, 보관값은 일반 Uint8Array", () => {
		const hash = hashOf(Buffer.alloc(32, 7));
		expect(hash.value[0]).toBe(7);
		expect(Object.getPrototypeOf(hash.value)).toBe(Uint8Array.prototype);
	});
	// AI 수정: null·undefined 시험이 ok:false 만 보던 것을 details(expected·actualType)까지 단언하도록 바꿨다
	test("null·undefined → 예외 없이 Err", () => {
		expect(failureOf(null)).toEqual({
			expected: "Uint8Array(32)",
			actualType: "null",
		});
		expect(failureOf(undefined)).toEqual({
			expected: "Uint8Array(32)",
			actualType: "undefined",
		});
	});
	// AI 수정: 타입 우회 입력 시험을 표(test.each)로 바꾸고 actualType 은 typeof(대부분 "object"), 실제 이름은 constructorName 으로 단언한다. 옛 from(2a1018c)에서 빨강이 되는 회귀 가드다. 직전 시험은 actualType 에 "Uint16Array" 등을 기대해 실패했다
	test.each([
		["문자열 32자", "a".repeat(32), "string", "String"],
		["Uint16Array(32)", new Uint16Array(32), "object", "Uint16Array"],
		["Array(32)", new Array(32).fill(0), "object", "Array"],
		["{length: 32}", { length: 32 }, "object", "Object"],
		["숫자 5", 5, "number", "Number"],
	])(
		"타입 우회 %s → Err, length 없이 실제 타입",
		(_name, input, actualType, constructorName) => {
			expect(failureOf(input)).toEqual({
				expected: "Uint8Array(32)",
				actualType,
				constructorName,
			});
		},
	);
});
// AI 수정: CLAUDE.md §3 형식에 맞춰 직접 작성 블록의 닫는 표기를 더했다
// 직접 작성 끝

// 직접 작성(H)
// AI 수정: 이유 보충 — 여는 줄에 한 줄 이유가 없어 describe 제목에서 읽어 적는다(AI 추정): TokenHash.equals 의 바이트 단위 값 비교·클래스 비교를 확인하는 시험 블록
describe("TokenHash.equals 동작 검증", () => {
	test("같은 바이트의 서로 다른 인스턴스 → true, 자기 자신 → true.", () => {
		const inst_a = new Uint8Array(32);
		const testone = TokenHash.from(inst_a);
		const testtwo = TokenHash.from(inst_a);
		expect(testone.ok).toBe(true);
		expect(testtwo.ok).toBe(true);
		if (testone.ok && testtwo.ok) {
			const hashone = testone.value;
			const hashtwo = testtwo.value;
			expect(hashone.equals(hashtwo)).toBe(true);
			expect(hashone.equals(hashone)).toBe(true);
		}
	});
	// AI 수정: 첫 바이트·마지막 바이트를 따로 검증하는 시험으로 바꿨다. 둘을 동시에 바꾸던 시험은 한쪽 비교가 빠져도 통과했다
	test.each([0, 31])("바이트 [%i] 만 다름 → false", (i) => {
		const other = new Uint8Array(32);
		other[i] = 1;
		expect(hashOf(new Uint8Array(32)).equals(hashOf(other))).toBe(false);
	});
	test("같은 32바이트를 담은 다른 ValueObject 하위 클래스 → false(클래스 비교 가드).", () => {
		class Test extends ValueObject<Uint8Array> {
			constructor(b: Uint8Array) {
				super(b);
			}
		}
		const inst = new Uint8Array(32);
		const t = new Test(inst);
		const result = TokenHash.from(inst);
		if (!result.ok) throw new Error("성공이어야 한다");
		expect(result.value.equals(t)).toBe(false);
	});
});
// AI 수정: CLAUDE.md §3 형식에 맞춰 직접 작성 블록의 닫는 표기를 더했다
// 직접 작성 끝

// 직접 작성(H)
// AI 수정: 이유 보충 — 여는 줄에 한 줄 이유가 없어 describe 제목에서 읽어 적는다(AI 추정): TokenHash.toBytes 의 복사본 반환·내부 값 격리를 확인하는 시험 블록
describe("TokenHash.toBytes 동작 검증", () => {
	test("호출마다 새 배열(a !== b), 내용은 같음", () => {
		const inst = new Uint8Array(32);
		inst[0] = 32;
		const result = TokenHash.from(inst);
		if (!result.ok) throw new Error("성공이어야 한다");
		const tokenhash = result.value;
		const cpy = tokenhash.toBytes();
		expect(tokenhash.value !== cpy).toBe(true);
		expect(tokenhash.value[0] === cpy[0]).toBe(true);
	});
	// AI 수정: 반환값 변경이 value 와 다음 toBytes() 에 영향이 없는지를 값 전체로 단언하도록 바꿨다. 제목은 fill(1) 인데 본문은 fill(-1) 이던 불일치도 정리했다
	test("반환값을 바꿔도 value 와 다음 toBytes() 는 그대로", () => {
		const hash = hashOf(new Uint8Array(32).fill(7));
		const out = hash.toBytes();
		out[0] = 55;
		out.fill(1);
		expect(hash.value[0]).toBe(7);
		expect(hash.toBytes()).toEqual(new Uint8Array(32).fill(7));
	});
});
// AI 수정: CLAUDE.md §3 형식에 맞춰 직접 작성 블록의 닫는 표기를 더했다
// 직접 작성 끝

// AI 작성: toBytes() 반환 타입이 ArrayBuffer 기반임을 타입 수준에서 고정하는 회귀 가드. 반환형이 Uint8Array<ArrayBufferLike> 로 넓어지면 crypto.subtle.digest 의 인자(BufferSource)에 맞지 않아 typecheck 가 TS2345 로 실패한다. b187759 에서 표기를 더하며 한 번 넓어졌던 것을 되돌리지 않기 위한 장치다
describe("TokenHash.toBytes 반환 타입", () => {
	test("crypto.subtle.digest 에 그대로 넘길 수 있다", async () => {
		const digest = await crypto.subtle.digest(
			"SHA-256",
			hashOf(new Uint8Array(32)).toBytes(),
		);
		expect(digest.byteLength).toBe(32);
	});
});
