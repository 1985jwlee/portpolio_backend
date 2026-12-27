import { describe, expect, test } from "bun:test";
import { isUnknownOutcome, toApiFailure } from "../src/lib/api-failure.ts";

describe("toApiFailure", () => {
	test("계약 본문에서 code·rule·traceId 를 뽑는다", () => {
		expect(
			toApiFailure({
				status: 400,
				value: {
					error: {
						code: "invalid_display_name",
						traceId: "t1",
						details: { rule: "invisible" },
					},
				},
				headers: new Headers(),
			}),
		).toEqual({
			status: 400,
			code: "invalid_display_name",
			rule: "invisible",
			traceId: "t1",
		});
	});

	test("HTML 본문의 429 는 상태로 분류하고 5초를 쓴다", () => {
		expect(
			toApiFailure({ status: 429, value: "<html>", headers: undefined }),
		).toEqual({ status: 429, code: undefined, retryAfterSeconds: 5 });
	});

	test.each([
		["details 가 Retry-After 보다 먼저", { retryAfterSeconds: 7 }, "30", 7],
		["details 가 없으면 Retry-After", {}, "30", 30],
		["숫자가 아닌 Retry-After 는 버린다", {}, "Wed, 21 Oct 2015", 5],
	])("%s", (_name, details, header, expected) => {
		const failure = toApiFailure({
			status: 429,
			value: { error: { code: "rate_limited", details } },
			headers: new Headers({ "retry-after": header }),
		});
		expect(failure.retryAfterSeconds).toBe(expected);
	});

	test("본문 없는 503 은 결과를 모른다, write_locked 는 안다", () => {
		const bare = toApiFailure({
			status: 503,
			value: undefined,
			headers: undefined,
		});
		expect(isUnknownOutcome(bare)).toBe(true);
		const locked = toApiFailure({
			status: 503,
			value: { error: { code: "write_locked", details: { reason: "점검" } } },
			headers: undefined,
		});
		expect(isUnknownOutcome(locked)).toBe(false);
		expect(locked.reason).toBe("점검");
	});
});
