// 실패 로그의 필드 규약(F17 §6.1) — `err.code` 는 AppError.code 만이고 SQLSTATE 를 붙이지 않는다.
import { describe, expect, test } from "bun:test";
import type { UnitOfWork } from "@pf/db";
import { Result, TransientError } from "@pf/kernel";
import { RetryPolicy } from "../src/service/retry-policy.ts";
import {
	recordFailure,
	releaseOrLog,
} from "../src/usecase/event/delivery-batch.ts";
import { ReapLeases } from "../src/usecase/event/reap-leases.ts";

const EVENT_ID = "00000000-0000-0000-0000-000000000001";
const dbError = () => new TransientError({ details: { sqlstate: "57014" } });

/** 트랜잭션을 열지 못하는 UoW. */
const brokenUow: UnitOfWork = {
	run: async () => Result.err(dbError()),
};

function collector() {
	const lines: [string, unknown][] = [];
	return {
		lines,
		log: {
			error: (msg: string, fields?: unknown) => {
				lines.push([msg, fields]);
			},
		},
	};
}

describe("이벤트 실패 로그", () => {
	test("반납 실패", async () => {
		const { lines, log } = collector();

		await releaseOrLog(brokenUow, log, async () => 0);

		expect(lines).toEqual([
			["event release failed", { "err.code": "unavailable" }],
		]);
	});

	test("실패 기록이 실패하면 이벤트 id·종류를 남긴다", async () => {
		const { lines, log } = collector();

		await recordFailure({
			uow: brokenUow,
			clock: { now: () => new Date(0) },
			policy: new RetryPolicy({
				baseSeconds: 1,
				factor: 2,
				capSeconds: 1,
				maxAttempts: 1,
			}),
			random: () => 0,
			trace: { record: async () => {} },
			log,
			message: {
				attempts: 1,
				envelope: {
					id: EVENT_ID,
					seq: 1,
					type: "guestbook.entry_posted",
					version: 1,
					occurredAt: new Date(0),
					payload: {},
					aggregate: { type: "entry", id: EVENT_ID, version: 1 },
					traceId: EVENT_ID,
					ownerKey: null,
				},
			},
			error: dbError(),
			mark: async () => true,
		});

		expect(lines).toEqual([
			[
				"event failure not recorded",
				{
					event_id: EVENT_ID,
					event_type: "guestbook.entry_posted",
					"err.code": "unavailable",
				},
			],
		]);
	});

	test("임대 회수 실패는 회수기가 따로 남기지 않는다", async () => {
		const { lines, log } = collector();
		const reaper = new ReapLeases({
			uow: brokenUow,
			outbox: { reap: async () => [] } as never,
			inboxes: [],
			trace: { record: async () => {} },
			maxAttempts: 8,
			log,
		});

		await expect(reaper.runOnce()).rejects.toThrow(TransientError);

		// 같은 실패를 작업 루프가 `job failed` 로 한 번만 남긴다.
		expect(lines).toEqual([]);
	});
});
