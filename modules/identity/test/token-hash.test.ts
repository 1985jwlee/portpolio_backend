import { describe, expect, test } from "bun:test";
import { TokenHash } from "../src";

// 직접 작성(H)
describe("TokenHash.from 동작 검증", () => {
    test("32바이트 Uint8Array → ok, 보관값 길이 32", () => {});
    test("복사 격리: from 뒤에 원본 src[0] = 99로 바꿔도 value[0]이 그대로", () => {});
    test("Buffer.alloc(32)와 64바이트에서 뽑은 subarray(10, 42) 뷰 → ok(뷰는 byteOffset 0의 복사본)", () => {});
    test("null·undefined → 예외를 던지지 않고 ok: false", () => {});
    test("타입 우회 입력(문자열 32자, Uint16Array(32), Array(32), {length: 32}, 숫자 5) → ok: false이고 details.actualType·constructorName이 입력의 실제 타입. 이 케이스가 AI 수정 커밋이 고친 결함의 회귀 가드입니다. 옛 from(2a1018c)에서는 빨강이어야 시험이 실제로 잡는다는 증거가 됩니다.", () => {});
});

// 직접 작성(H)
describe("TokenHash.equals 동작 검증", () => {
    test("같은 바이트의 서로 다른 인스턴스 → true, 자기 자신 → true.", ()=>{});
    test("첫 바이트만 / 마지막 바이트만 다름 → false.", ()=>{});
    test("같은 32바이트를 담은 다른 ValueObject 하위 클래스 → false(클래스 비교 가드).", ()=>{});
});

// 직접 작성(H)
describe("TokenHash.toByte 동작 검증", () => {
    test("호출마다 새 배열(a !== b), 내용은 같음", ()=>{});
    test("반환값에 [0] = 55나 fill(1)을 해도 value와 다음 toBytes()는 그대로", ()=>{});
});