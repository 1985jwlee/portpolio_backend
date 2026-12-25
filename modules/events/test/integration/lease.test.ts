// 임대·반납·회수(L3) — 회수된 행의 옛 토큰은 아무것도 바꾸지 못하고, 시작하지 않은 행은 시도 횟수를 쓰지 않는다.
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { Result } from "@pf/kernel";
import { FAULT_POINTS } from "@pf/testkit";
import {
	LEASE_SECONDS,
	MAX_ATTEMPTS,
	type Pipeline,
	SETUP_TIMEOUT_MS,
	startPipeline,
	uuid,
} from "./pipeline-harness";

let p: Pipeline;

beforeAll(async () => {
	p = await startPipeline();
}, SETUP_TIMEOUT_MS);
afterAll(() => p.close());
beforeEach(() => p.reset());

const never = () => false;
const expireLease = () => p.clock.advance(LEASE_SECONDS * 1000 + 1000);
const CONSUMER = "guestbook-projector";

describe("임대 만료", () => {
	test("inbox: 완료 직전에 멈춘 A 가 회수된 뒤 깨어나면 핸들러를 부르지 않는다", async () => {
		await p.append(p.event(1));
		await p.dispatcher().runOnce(never);
		let calls = 0;
		const runner = p.runner(async () => {
			calls += 1;
			return Result.ok(undefined);
		});
		const gate = p.faults.delayAt(FAULT_POINTS.MESSAGE_RUNNER_BEFORE_COMPLETE);
		const a = runner.runOnce(never);
		await gate.reached;

		expireLease();
		expect(await p.reaper().runOnce()).toEqual({ reaped: 1 });
		p.faults.clear();
		expect(await runner.runOnce(never)).toEqual({ processed: 1 });
		gate.release();

		expect(await a).toEqual({ processed: 0 });
		expect(calls).toBe(1);
		expect(await p.rows("guestbook.inbox_message")).toEqual([
			{ status: "processed", attempts: 2, last_error: "lease_expired" },
		]);
	});

	test("outbox: 선점 뒤에 멈춘 A 는 회수된 행을 전달하지도 되돌리지도 못한다", async () => {
		await p.append(p.event(1));
		const gate = p.faults.delayAt(FAULT_POINTS.OUTBOX_DISPATCHER_AFTER_CLAIM);
		const a = p.dispatcher().runOnce(never);
		await gate.reached;

		expireLease();
		await p.reaper().runOnce();
		p.faults.clear();
		expect(await p.dispatcher().runOnce(never)).toEqual({ delivered: 1 });
		gate.release();

		expect(await a).toEqual({ delivered: 0 });
		expect(await p.rows("events.outbox_event")).toEqual([
			{ status: "published", attempts: 2, last_error: "lease_expired" },
		]);
	});

	test("outbox·inbox: 다른 실행이 다시 선점한 행에 옛 토큰은 complete·fail·release 모두 0행이다", async () => {
		await p.append(p.event(1));
		const stale = p.ids.next();
		const request = {
			token: stale,
			owner: "a",
			limit: 1,
			leaseSeconds: LEASE_SECONDS,
		};
		await p.tx((tx) => p.outbox.claim(tx, request));
		expireLease();
		await p.reaper().runOnce();
		// 다시 선점해 `processing` 으로 둔다 — 상태 조건만으로는 옛 토큰을 막지 못하는 상황이다.
		await p.tx((tx) => p.outbox.claim(tx, { ...request, token: p.ids.next() }));
		const dead = { kind: "dead", lastError: "x" } as const;
		expect(
			await p.tx(async (tx) => [
				await p.outbox.markPublished(tx, uuid(1), stale),
				await p.outbox.fail(tx, uuid(1), stale, dead),
				await p.outbox.release(tx, [uuid(1)], stale),
			]),
		).toEqual([false, false, 0]);

		expireLease();
		await p.reaper().runOnce();
		await p.dispatcher().runOnce(never);
		await p.tx((tx) => p.inbox.claim(tx, { ...request, consumer: CONSUMER }));
		expireLease();
		await p.reaper().runOnce();
		await p.tx((tx) =>
			p.inbox.claim(tx, {
				...request,
				token: p.ids.next(),
				consumer: CONSUMER,
			}),
		);
		expect(
			await p.tx(async (tx) => [
				await p.inbox.complete(tx, CONSUMER, uuid(1), stale),
				await p.inbox.fail(tx, CONSUMER, uuid(1), stale, dead),
				await p.inbox.release(tx, CONSUMER, [uuid(1)], stale),
			]),
		).toEqual([false, false, 0]);
	});

	test("만료 시각과 정확히 같으면 회수하지 않는다", async () => {
		await p.append(p.event(1));
		await p.tx((tx) =>
			p.outbox.claim(tx, {
				token: p.ids.next(),
				owner: "a",
				limit: 1,
				leaseSeconds: LEASE_SECONDS,
			}),
		);

		p.clock.advance(LEASE_SECONDS * 1000);
		expect(await p.reaper().runOnce()).toEqual({ reaped: 0 });
		p.clock.advance(1);
		expect(await p.reaper().runOnce()).toEqual({ reaped: 1 });
	});

	test("시도 횟수를 다 쓴 행은 회수할 때 dead 가 된다", async () => {
		await p.append(p.event(1));
		await p.admin`update events.outbox_event set status = 'processing', attempts = ${MAX_ATTEMPTS}, lease_until = ${p.clock.now()}`;

		expireLease();
		await p.reaper().runOnce();

		expect((await p.rows("events.outbox_event"))[0]?.status).toBe("dead");
		expect(p.errors).toEqual(["event dead"]);
		expect(p.errorFields).toEqual([
			{
				event_id: expect.any(String),
				event_type: expect.any(String),
				"err.code": "lease_expired",
			},
		]);
	});

	test("inbox 도 회수할 때 dead 가 되면 이벤트 종류를 남긴다", async () => {
		await p.append(p.event(1));
		await p.dispatcher().runOnce(never);
		await p.admin`update guestbook.inbox_message set status = 'processing', attempts = ${MAX_ATTEMPTS}, lease_until = ${p.clock.now()}`;

		expireLease();
		await p.reaper().runOnce();

		expect(p.errorFields).toEqual([
			{
				event_id: expect.any(String),
				event_type: p.event(1).type,
				"err.code": "lease_expired",
			},
		]);
	});
});

describe("배치 중단(D13)", () => {
	/** 첫 건을 처리한 뒤에 멈추라고 답한다. */
	const stopAfterFirst = () => {
		let asked = 0;
		return () => asked++ > 0;
	};

	test("outbox: 남은 행은 바로 new 로 돌아가고 9번 되풀이해도 dead 가 없다", async () => {
		await p.append(p.event(1), p.event(2), p.event(3));

		await p.dispatcher().runOnce(stopAfterFirst());
		expect(await p.rows("events.outbox_event")).toEqual([
			{ status: "published", attempts: 1, last_error: null },
			{ status: "new", attempts: 0, last_error: null },
			{ status: "new", attempts: 0, last_error: null },
		]);

		for (let i = 0; i < 9; i += 1) {
			await p.dispatcher().runOnce(() => true);
		}
		const left = await p.rows("events.outbox_event");
		expect(left.slice(1).map((r) => [r.status, r.attempts])).toEqual([
			["new", 0],
			["new", 0],
		]);
	});

	test("inbox: 남은 행은 바로 received 로 돌아가고 시도 횟수는 0 이다", async () => {
		await p.append(p.event(1), p.event(2), p.event(3));
		await p.dispatcher().runOnce(never);

		await p.runner().runOnce(stopAfterFirst());
		for (let i = 0; i < 9; i += 1) {
			await p.runner().runOnce(() => true);
		}

		const rows = await p.rows("guestbook.inbox_message");
		expect(rows.map((r) => [r.status, r.attempts])).toEqual([
			["processed", 1],
			["received", 0],
			["received", 0],
		]);
	});

	test("남은 임대가 처리 제한보다 짧으면 시작하지 않고 반납한다", async () => {
		await p.append(p.event(1), p.event(2));
		await p.dispatcher().runOnce(never);
		let calls = 0;

		await p
			.runner(async () => {
				calls += 1;
				p.clock.advance(21_000);
				return Result.ok(undefined);
			})
			.runOnce(never);

		expect(calls).toBe(1);
		expect((await p.rows("guestbook.inbox_message"))[1]).toMatchObject({
			status: "received",
			attempts: 0,
		});
	});
});
