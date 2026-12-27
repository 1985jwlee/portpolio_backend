import { describe, expect, test } from "bun:test";
import type { Entry, PostOutcome } from "../src/lib/guestbook.ts";
import {
	actorOf,
	afterRefresh,
	attemptFor,
	HELD_BACK,
	type Remembered,
	rememberAfter,
} from "../src/lib/post-memory.ts";

const intent = { key: "key-1", input: { body: "안녕" } };
const other = { key: "key-0", input: { body: "다른 글" } };

const USER_A = "user:a";
const USER_B = "user:b";
const GUEST_1 = "anonymous:손님-1";
const GUEST_2 = "anonymous:손님-2";

// 처음 보낸 신분 → 지금 신분. `same` 은 서버가 같은 행위자로 보는가.
const IDENTITY = [
	["같은 사용자", USER_A, USER_A, true],
	["같은 손님", GUEST_1, GUEST_1, true],
	["로그아웃", USER_A, GUEST_1, false],
	["다른 계정", USER_A, USER_B, false],
	["다른 손님", GUEST_1, GUEST_2, false],
	["로그인", GUEST_1, USER_A, false],
	["지금을 모름", USER_A, undefined, false],
	["처음을 모름", undefined, GUEST_1, false],
	["둘 다 모름", undefined, undefined, false],
] as const;

const failure = { status: 503, code: "write_locked" } as const;
const OUTCOMES = {
	posted: { kind: "posted", entry: {} as Entry },
	unknown: { kind: "unknown", failure: { status: 500, code: undefined } },
	rejected: { kind: "rejected", failure, mayBeSaved: false },
	uncertainRejected: { kind: "rejected", failure, mayBeSaved: true },
	keyReuse: {
		kind: "rejected",
		failure: { status: 422, code: "idempotency_key_reuse" },
		mayBeSaved: true,
	},
} as const satisfies Record<string, PostOutcome>;

const PREVIOUS = ["없음", "다른 글", "거절됨", "결과 모름"] as const;

function previousOf(
	name: (typeof PREVIOUS)[number],
	sentAs: string | undefined,
): Remembered | undefined {
	switch (name) {
		case "없음":
			return undefined;
		case "다른 글":
			return { intent: other, sentAs, mayBeSaved: true };
		case "거절됨":
			return { intent, sentAs, mayBeSaved: false };
		case "결과 모름":
			return { intent, sentAs, mayBeSaved: true };
	}
}

describe("이전 상태 × 신분 변화 × 결과", () => {
	for (const previous of PREVIOUS) {
		for (const [change, first, now, same] of IDENTITY) {
			const uncertain = previous === "결과 모름";
			const attempt = attemptFor(previousOf(previous, first), intent, now);
			const sentAs = uncertain ? first : now;

			test(`${previous} · ${change}: 보낼지와 기준 신분`, () => {
				expect(attempt).toEqual({
					intent,
					mayBeSaved: uncertain,
					sentAs,
					send: uncertain ? same : true,
				});
			});

			const kept = (mayBeSaved: boolean) => ({ intent, sentAs, mayBeSaved });
			test.each([
				["posted", undefined],
				["unknown", kept(true)],
				["rejected", kept(false)],
				["uncertainRejected", kept(true)],
				["keyReuse", undefined],
			] as const)(`${previous} · ${change} · %s: 기억`, (name, expected) => {
				expect(rememberAfter(attempt, OUTCOMES[name])).toEqual(expected);
			});
		}
	}

	test("보내지 않은 시도는 처음 신분의 결과 모름으로 남는다", () => {
		const attempt = attemptFor(
			previousOf("결과 모름", USER_A),
			intent,
			GUEST_1,
		);
		expect(rememberAfter(attempt, HELD_BACK)).toEqual({
			intent,
			sentAs: USER_A,
			mayBeSaved: true,
		});
	});
});

describe("afterRefresh — 401 뒤의 재전송", () => {
	test.each([
		["같은 사용자", USER_A, USER_A, true],
		["로그아웃", USER_A, GUEST_1, false],
		["다른 계정", USER_A, USER_B, false],
		["사용자였는데 모름", USER_A, undefined, false],
		["새 손님 세션", GUEST_1, GUEST_2, true],
		["손님이 로그인", GUEST_1, USER_A, true],
		["처음을 모름", undefined, GUEST_1, true],
	] as const)("%s", (_name, first, now, allowed) => {
		const attempt = attemptFor(undefined, intent, first);
		expect(afterRefresh(attempt, now)).toEqual(
			allowed ? { ...attempt, sentAs: now } : undefined,
		);
	});
});

test("actorOf 는 사용자를 id 로, 손님을 세션에서 나온 이름으로 가른다", () => {
	const base = { displayName: "kim", isAdmin: false, writeLocked: false };
	expect(actorOf({ ...base, kind: "user", userId: "a" })).toBe("user:a");
	expect(actorOf({ ...base, kind: "anonymous" })).toBe("anonymous:kim");
	expect(actorOf(undefined)).toBeUndefined();
});
