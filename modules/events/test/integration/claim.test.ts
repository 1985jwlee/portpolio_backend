// outbox 기록과 선점(L3) — 원자성, 동시 선점, 집합체 선두 규칙, 전달의 단계 기록.
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { TransientError } from "@pf/kernel";
import { FAULT_POINTS } from "@pf/testkit";
import {
	OUTBOX_WRITER_AFTER_APPEND,
	OUTBOX_WRITER_BEFORE_APPEND,
} from "../../src/adapter/postgres/outbox-writer";
import { OUTBOX_DISPATCHER_AFTER_CLAIM } from "../../src/usecase/event/dispatch-outbox";
import { MESSAGE_RUNNER_BEFORE_COMPLETE } from "../../src/usecase/event/run-inbox";
import {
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

const claim = () =>
	p.tx((tx) =>
		p.outbox.claim(tx, {
			token: p.ids.next(),
			owner: "test",
			limit: 50,
			leaseSeconds: 30,
		}),
	);

describe("outbox", () => {
	test("지점 이름이 testkit 의 목록과 같다", () => {
		expect<string>(OUTBOX_WRITER_BEFORE_APPEND).toBe(
			FAULT_POINTS.OUTBOX_WRITER_BEFORE_APPEND,
		);
		expect<string>(OUTBOX_WRITER_AFTER_APPEND).toBe(
			FAULT_POINTS.OUTBOX_WRITER_AFTER_APPEND,
		);
		expect<string>(OUTBOX_DISPATCHER_AFTER_CLAIM).toBe(
			FAULT_POINTS.OUTBOX_DISPATCHER_AFTER_CLAIM,
		);
		expect<string>(MESSAGE_RUNNER_BEFORE_COMPLETE).toBe(
			FAULT_POINTS.MESSAGE_RUNNER_BEFORE_COMPLETE,
		);
	});

	test.each([
		FAULT_POINTS.OUTBOX_WRITER_BEFORE_APPEND,
		FAULT_POINTS.OUTBOX_WRITER_AFTER_APPEND,
	])("%s 에서 실패하면 행도 단계도 남지 않는다", async (point) => {
		p.faults.failAt(point);

		await expect(p.append(p.event(1))).rejects.toThrow();

		expect(await p.rows("events.outbox_event")).toEqual([]);
		const steps = await p.admin`select 1 from events.trace_step`;
		expect(steps.length).toBe(0);
	});

	test("동시 8개가 한 건을 선점하면 한 곳만 받는다", async () => {
		await p.append(p.event(1));

		const claimed = await Promise.all(Array.from({ length: 8 }, claim));

		expect(claimed.flat()).toHaveLength(1);
	});

	test("같은 집합체의 뒤 이벤트는 앞이 끝나기 전에 선점되지 않고, dead 는 막지 않는다", async () => {
		await p.append(p.event(1, 1), p.event(2, 1), p.event(3, 2));

		expect((await claim()).map((m) => m.envelope.id)).toEqual([
			uuid(1),
			uuid(3),
		]);
		expect(await claim()).toEqual([]);

		await p.admin`update events.outbox_event set status = 'dead' where id = ${uuid(1)}`;
		expect((await claim()).map((m) => m.envelope.id)).toEqual([uuid(2)]);
	});

	test("전달하면 발행완료가 되고 단계가 순서대로 남으며 봉투가 그대로 도착한다", async () => {
		await p.append(p.event(1));

		expect(await p.dispatcher().runOnce(() => false)).toEqual({
			delivered: 1,
		});
		expect(await p.runner().runOnce(() => false)).toEqual({ processed: 1 });

		const steps =
			await p.admin`select step, detail from events.trace_step order by id`;
		expect(steps.map((s: { step: string }) => s.step)).toEqual([
			"written",
			"outboxed",
			"dispatched",
			"received",
			"processed",
		]);
		const [row] = await p.admin`
			select source, seq::int as seq, owner_key, jsonb_typeof(payload) as kind from guestbook.inbox_message`;
		expect({ ...row }).toEqual({
			source: "events",
			seq: 1,
			owner_key: "session:s",
			kind: "object",
		});
	});

	test("리더가 아니면 선점하지 않는다", async () => {
		await p.append(p.event(1));

		await p.dispatcher(async () => false).runOnce(() => false);

		expect((await p.rows("events.outbox_event"))[0]).toMatchObject({
			status: "new",
			attempts: 0,
		});
	});

	test("전달이 실패하면 재시도 예약을 하고 코드만 남긴다", async () => {
		await p.append(p.event(1));
		const failing = p.transport.subscribe("failing", async () => {
			throw new TransientError({ message: "본문이 든 메시지" });
		});

		await p.dispatcher().runOnce(() => false);
		failing.close();

		expect(await p.rows("events.outbox_event")).toEqual([
			{ status: "new", attempts: 1, last_error: "unavailable" },
		]);
		expect(await p.rows("guestbook.inbox_message")).toEqual([]);
	});
});
