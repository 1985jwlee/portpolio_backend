// 한 배치에서 실패가 두 건일 때 — 첫 실패 기록이 안 돼도 둘째 실패는 기록하고, 던지는 값은 처음 것이다(D11).
import { describe, expect, test } from "bun:test";
import type { TxContext, UnitOfWork } from "@pf/db";
import { PermanentError, Result, TransientError } from "@pf/kernel";
import { RetryPolicy } from "../src/service/retry-policy.ts";
import { DispatchOutbox } from "../src/usecase/event/dispatch-outbox.ts";
import { RunInbox } from "../src/usecase/event/run-inbox.ts";

const FIRST = "00000000-0000-0000-0000-000000000001";
const SECOND = "00000000-0000-0000-0000-000000000002";

const message = (id: string) => ({
	attempts: 1,
	envelope: {
		id,
		seq: 1,
		type: "guestbook.entry_posted",
		version: 1,
		occurredAt: new Date(0),
		payload: {},
		aggregate: { type: "entry", id, version: 1 },
		traceId: id,
		ownerKey: null,
	},
});

/** 처리 트랜잭션은 둘 다 영구 오류, 실패 기록 트랜잭션은 첫 번째만 열리지 않는다. */
function scenario(processName: string) {
	const recordError = new TransientError();
	const marked: [string, string][] = [];
	const logged: [string, unknown][] = [];
	let records = 0;
	const uow = {
		run: async (
			fn: (tx: TxContext) => Promise<unknown>,
			opts?: { name?: string },
		) => {
			if (opts?.name === processName) {
				return Result.err(new PermanentError());
			}
			if (opts?.name === "events.record_failure" && ++records === 1) {
				return Result.err(recordError);
			}
			return fn({ now: new Date(0) } as TxContext);
		},
	} as UnitOfWork;
	return {
		recordError,
		marked,
		logged,
		deps: {
			uow,
			clock: { now: () => new Date(0) },
			ids: { next: () => FIRST },
			faults: { hit: async () => {} },
			trace: { record: async () => {} },
			policy: new RetryPolicy({
				baseSeconds: 1,
				factor: 2,
				capSeconds: 1,
				maxAttempts: 8,
			}),
			random: () => 0,
			log: {
				error: (msg: string, fields?: unknown) => {
					logged.push([msg, fields]);
				},
			},
			owner: "test",
			leaseSeconds: 30,
			handlerTimeoutSeconds: 10,
			batchSize: 2,
		},
		claim: async () => [message(FIRST), message(SECOND)],
	};
}

function expectSecondRecorded(s: ReturnType<typeof scenario>) {
	expect(s.marked).toEqual([[SECOND, "dead"]]);
	expect(s.logged.map(([msg]) => msg)).toEqual([
		"event failure not recorded",
		"event dead",
	]);
}

describe("같은 배치의 둘째 실패", () => {
	test("outbox 디스패처", async () => {
		const s = scenario("events.dispatch.deliver");
		const dispatcher = new DispatchOutbox({
			...s.deps,
			leader: { tryLead: async () => true },
			store: {
				claim: s.claim,
				fail: async (
					_tx: TxContext,
					id: string,
					_token: string,
					outcome: { kind: string },
				) => {
					s.marked.push([id, outcome.kind]);
					return true;
				},
			} as never,
			transport: {} as never,
			targets: 1,
		});

		const error = await dispatcher
			.runOnce(() => false)
			.catch((thrown: unknown) => thrown);

		expect(error).toBe(s.recordError);
		expectSecondRecorded(s);
	});

	test("inbox 러너", async () => {
		const s = scenario("events.inbox.handle");
		const runner = new RunInbox({
			...s.deps,
			handler: { consumer: "c" } as never,
			store: {
				claim: s.claim,
				fail: async (
					_tx: TxContext,
					_consumer: string,
					id: string,
					_token: string,
					outcome: { kind: string },
				) => {
					s.marked.push([id, outcome.kind]);
					return true;
				},
			} as never,
		});

		const error = await runner
			.runOnce(() => false)
			.catch((thrown: unknown) => thrown);

		expect(error).toBe(s.recordError);
		expectSecondRecorded(s);
	});
});
