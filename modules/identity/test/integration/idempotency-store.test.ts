// 멱등 저장소 통합 시험(L3) — 실제 Postgres 의 identity.request_key 위에서 선점·재생·거절·동시성을 본다.
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import {
	IdempotencyKeyReuseError,
	type IdempotencyScope,
	RequestInProgressError,
	Result,
} from "@pf/kernel";
import { PgIdempotencyStore } from "../../src/adapter/postgres/idempotency-store";
import { HOUR_MS, T0 } from "../support/builders";
import { type Harness, SETUP_TIMEOUT_MS, startHarness } from "./login-harness";

const TEST_TIMEOUT_MS = 30_000;
const KEY = "01900000-0000-7000-8000-0000000000c1";
const ACTOR = "user:01900000-0000-7000-8000-0000000000aa";
const scope = (requestHash = "h1"): IdempotencyScope => ({
	actorKey: ACTOR,
	key: KEY,
	requestHash,
});
const RESPONSE = { status: 200, body: { kind: "user", displayName: "새이름" } };

let h: Harness;
const store = new PgIdempotencyStore();

beforeAll(async () => {
	h = await startHarness();
}, SETUP_TIMEOUT_MS);
afterAll(async () => {
	await h?.close();
});
beforeEach(async () => {
	await h.reset();
	h.clock.set(T0);
});

const rows = () =>
	h.admin.unsafe(
		"select status, request_hash, response_status, jsonb_typeof(response_body) as body_type, response_body from identity.request_key",
	);

/** 선점하고 완료까지 한 tx 로 커밋한다. */
async function claimAndComplete(s = scope()) {
	return h.uow.run(async (tx) => {
		const claimed = await store.claim(tx, s);
		if (claimed.ok && claimed.value.kind === "claimed") {
			await store.complete(tx, s, RESPONSE);
		}
		return claimed;
	});
}

describe("PgIdempotencyStore", () => {
	test(
		"선점 → 완료하면 done 행이 남고 response_body 는 jsonb 객체다",
		async () => {
			const out = await claimAndComplete();
			expect(out.ok && out.value).toEqual({ kind: "claimed" });
			expect((await rows())[0]).toMatchObject({
				status: "done",
				response_status: 200,
				body_type: "object",
			});
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"같은 키·같은 요청은 재생한다",
		async () => {
			await claimAndComplete();
			const second = await h.uow.run((tx) => store.claim(tx, scope()));
			expect(second.ok && second.value).toEqual({
				kind: "replay",
				response: RESPONSE,
			});
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"같은 키·다른 요청 해시는 IdempotencyKeyReuseError",
		async () => {
			await claimAndComplete();
			const second = await h.uow.run((tx) => store.claim(tx, scope("h2")));
			expect(!second.ok && second.error).toBeInstanceOf(
				IdempotencyKeyReuseError,
			);
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"24시간이 지난 행은 새 요청이 인수한다",
		async () => {
			await claimAndComplete();
			h.clock.set(new Date(T0.getTime() + 24 * HOUR_MS + 1));
			const second = await h.uow.run((tx) => store.claim(tx, scope("h2")));
			expect(second.ok && second.value).toEqual({ kind: "claimed" });
			expect((await rows())[0]).toMatchObject({
				status: "in_progress",
				request_hash: "h2",
			});
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"24시간 안(경계 포함 직전)에는 인수하지 않는다",
		async () => {
			await claimAndComplete();
			h.clock.set(new Date(T0.getTime() + 24 * HOUR_MS));
			const second = await h.uow.run((tx) => store.claim(tx, scope()));
			expect(second.ok && second.value.kind).toBe("replay");
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"본문이 Err 를 돌려 롤백하면 키가 남지 않는다",
		async () => {
			const out = await h.uow.run(async (tx) => {
				const claimed = await store.claim(tx, scope());
				if (!claimed.ok) return claimed;
				return Result.err(
					new RequestInProgressError({ message: "본문 실패를 흉내 낸다" }),
				);
			});
			expect(out.ok).toBe(false);
			expect(await rows()).toHaveLength(0);
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"동시 같은 키: 첫 tx 가 선점하고 쥔 동안 둘째는 기다렸다가 첫째 커밋 뒤 재생한다",
		async () => {
			let release: () => void = () => {};
			const gate = new Promise<void>((resolve) => {
				release = resolve;
			});
			let claimedFirst: () => void = () => {};
			const firstClaimed = new Promise<void>((resolve) => {
				claimedFirst = resolve;
			});
			const first = h.uow.run(async (tx) => {
				const claimed = await store.claim(tx, scope());
				claimedFirst();
				await gate;
				await store.complete(tx, scope(), RESPONSE);
				return claimed;
			});
			await firstClaimed;
			const second = h.uow.run((tx) => store.claim(tx, scope()));
			// 둘째가 잠금 대기에 들어갈 시간을 준다 — lock_timeout(2초)보다 짧게.
			await Bun.sleep(300);
			release();
			const [a, b] = await Promise.all([first, second]);
			expect(a.ok && a.value).toEqual({ kind: "claimed" });
			expect(b.ok && b.value).toEqual({ kind: "replay", response: RESPONSE });
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"첫 tx 가 2초 넘게 쥐면 둘째는 503 이 아니라 RequestInProgressError(409)다",
		async () => {
			let release: () => void = () => {};
			const gate = new Promise<void>((resolve) => {
				release = resolve;
			});
			let claimedFirst: () => void = () => {};
			const firstClaimed = new Promise<void>((resolve) => {
				claimedFirst = resolve;
			});
			const first = h.uow.run(async (tx) => {
				const claimed = await store.claim(tx, scope());
				claimedFirst();
				await gate;
				return claimed;
			});
			await firstClaimed;
			const second = await h.uow.run((tx) => store.claim(tx, scope()));
			expect(!second.ok && second.error).toBeInstanceOf(RequestInProgressError);
			release();
			await first;
		},
		TEST_TIMEOUT_MS,
	);
});
