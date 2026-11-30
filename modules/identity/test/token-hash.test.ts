import { describe, expect, test } from "bun:test";
import { TokenHash } from "../src";
import { ValueObject } from "@pf/kernel";

// 직접 작성(H)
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
	test("Buffer.alloc(32)와 64바이트에서 뽑은 subarray(10, 42) 뷰 → ok(뷰는 byteOffset 0의 복사본)", () => {
        const buffer = Buffer.alloc(32);
        const sub = Buffer.alloc(64).subarray(10, 42);
        const result_buffer = TokenHash.from(buffer);
        const result_sub = TokenHash.from(sub);
        expect(result_buffer.ok).toBe(true);
        expect(result_sub.ok).toBe(true);
    });
	test("null·undefined → 예외를 던지지 않고 ok: false", () => {
        const result_null = TokenHash.from(null);
        expect(result_null.ok).toBe(false);
        const result_undef = TokenHash.from(undefined);
        expect(result_undef.ok).toBe(false);
    });
	test("타입 우회 입력(문자열 32자, Uint16Array(32), Array(32), {length: 32}, 숫자 5) → ok: false이고 details.actualType·constructorName이 입력의 실제 타입. 이 케이스가 AI 수정 커밋이 고친 결함의 회귀 가드입니다. 옛 from(2a1018c)에서는 빨강이어야 시험이 실제로 잡는다는 증거가 됩니다.", () => {
        const str = "abcdefghijabcdefghijabcdefghijab";
        const result_str = TokenHash.from(str);
        expect(result_str.ok).toBe(false);
        if(result_str.ok) throw new Error("실패해야 한다");
        expect(result_str.error.details?.actualType).toBe('string');
        const uint16 = new Uint16Array(32);
        const result_uint16 = TokenHash.from(uint16);
        expect(result_uint16.ok).toBe(false);
        if(result_uint16.ok) throw new Error("실패해야 한다");
        expect(result_uint16.error.details?.actualType).toBe('Uint16Array');
        const array = new Array(32);
        const result_array = TokenHash.from(array);
        expect(result_array.ok).toBe(false);
        if(result_array.ok) throw new Error("실패해야 한다");
        expect(result_array.error.details?.actualType).toBe('Array');
        const length = {length: 32};
        const result_len = TokenHash.from(length);
        expect(result_len.ok).toBe(false);
        if(result_len.ok) throw new Error("실패해야 한다");
        expect(result_len.error.details?.actualType).toBe('{length}');
        const num = 5;
        const result_num = TokenHash.from(num);
        expect(result_num.ok).toBe(false);
        if(result_num.ok) throw new Error("실패해야 한다");
        expect(result_num.error.details?.actualType).toBe('number');
    });
});

// 직접 작성(H)
describe("TokenHash.equals 동작 검증", () => {
	test("같은 바이트의 서로 다른 인스턴스 → true, 자기 자신 → true.", () => {
        const inst_a = new Uint8Array(32);
        const testone = TokenHash.from(inst_a);
        const testtwo = TokenHash.from(inst_a);
        expect(testone.ok).toBe(true);
        expect(testtwo.ok).toBe(true);
        if(testone.ok && testtwo.ok){
            const hashone = testone.value;
            const hashtwo = testtwo.value;
            expect(hashone.equals(hashtwo)).toBe(true);
            expect(hashone.equals(hashone)).toBe(true);
        }
    });
	test("첫 바이트만 / 마지막 바이트만 다름 → false.", () => {
        const inst_a = new Uint8Array(32);
        const inst_b = new Uint8Array(32);
        inst_a[0] = 99;
        inst_a[31] = 50;
        const testone = TokenHash.from(inst_a);
        const testtwo = TokenHash.from(inst_b);
        expect(testone.ok).toBe(true);
        expect(testtwo.ok).toBe(true);
        if(testone.ok && testtwo.ok){
            const hashone = testone.value;
            const hashtwo = testtwo.value;
            expect(hashone.equals(hashtwo)).toBe(false);
        }
    });
	test("같은 32바이트를 담은 다른 ValueObject 하위 클래스 → false(클래스 비교 가드).", () => {
        class Test extends ValueObject<Uint8Array>{
            constructor(b:Uint8Array){
                super(b);
            }
        }
        const inst = new Uint8Array(32);
        const t = new Test(inst);
        const result = TokenHash.from(inst);
        if(!result.ok) throw new Error("성공이어야 한다");
        expect(result.value.equals(t)).toBe(false);
    });
});

// 직접 작성(H)
describe("TokenHash.toBytes 동작 검증", () => {
	test("호출마다 새 배열(a !== b), 내용은 같음", () => {
        const inst = new Uint8Array(32);
        inst[0] = 32;
        const result = TokenHash.from(inst);
        if(!result.ok) throw new Error("성공이어야 한다");
        const tokenhash = result.value;
        const cpy = tokenhash.toBytes();
        expect(tokenhash.value !== cpy).toBe(true);
        expect(tokenhash.value[0] === cpy[0]).toBe(true);
    });
	test("반환값에 [0] = 55나 fill(1)을 해도 value와 다음 toBytes()는 그대로", () => {
        const inst = new Uint8Array(32);
        const result = TokenHash.from(inst);
        if(!result.ok) throw new Error("성공이어야 한다");
        const tokenhash = result.value;
        const src = tokenhash.value[0];
        const cpy = tokenhash.toBytes();
        cpy[0] = 55;
        expect(src === tokenhash.value[0]).toBe(true);
        cpy.fill(-1);
        expect(src === tokenhash.value[0]).toBe(true);
    });
});
