// G9 의 커서 부분(L2).
import { describe, expect, test } from "bun:test";
import { decodeCursor, encodeCursor } from "../../src/service/cursor-codec";

const ID = "00000000-0000-7000-8000-000000000001";
const raw = (text: string) => Buffer.from(text).toString("base64url");

describe("커서", () => {
	test("부호화한 값을 그대로 푼다", () => {
		expect(decodeCursor(encodeCursor(ID))).toEqual({ ok: true, value: ID });
	});

	test.each([
		"",
		"!!!",
		raw("not json"),
		raw("null"),
		raw('{"x":1}'),
		raw('{"e":1}'),
		raw('{"e":"abc"}'),
	])("깨진 커서 %p 는 거절한다", (cursor) => {
		expect(decodeCursor(cursor).ok).toBe(false);
	});
});
