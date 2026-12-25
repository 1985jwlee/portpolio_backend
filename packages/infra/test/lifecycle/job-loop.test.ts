import { describe, expect, test } from "bun:test";
import { TransientError } from "@pf/kernel";
import { JobLoopComponent } from "../../src/index.ts";

const IDLE_INTERVAL_MS = 60_000;

function deferred() {
	let resolve: () => void = () => {};
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

async function until(condition: () => boolean): Promise<void> {
	const deadline = performance.now() + 2_000;
	while (!condition()) {
		if (performance.now() > deadline) {
			throw new Error("대기 초과");
		}
		await Bun.sleep(1);
	}
}

const quiet = { info: () => {}, error: () => {} };

describe("JobLoopComponent", () => {
	test("겹쳐 돌지 않고, 도는 중의 wake 는 한 번 더 돌린다", async () => {
		const gates = [deferred()];
		let runs = 0;
		let running = 0;
		let overlapped = false;
		const job = new JobLoopComponent({
			name: "j",
			intervalMs: IDLE_INTERVAL_MS,
			log: quiet,
			run: async () => {
				running += 1;
				overlapped ||= running > 1;
				runs += 1;
				await gates[runs - 1]?.promise;
				running -= 1;
			},
		});
		await job.start();
		job.wake();
		job.wake();
		gates[0]?.resolve();
		await until(() => runs === 2);

		job.wake();
		await until(() => runs === 3);
		await job.stop(1_000);

		expect(overlapped).toBe(false);
		expect(runs).toBe(3);
	});

	test("던져도 이어지지만 idleMs 는 줄지 않고, 로그는 바뀔 때만 남는다", async () => {
		let now = 0;
		let runs = 0;
		let failing = true;
		const lines: string[] = [];
		const job = new JobLoopComponent({
			name: "j",
			intervalMs: 1,
			nowMs: () => now,
			log: {
				info: (msg) => lines.push(msg),
				error: (msg) => lines.push(msg),
			},
			run: async () => {
				runs += 1;
				now += 1_000;
				if (failing) {
					throw new Error("x");
				}
			},
		});
		await job.start();
		await until(() => runs >= 3);
		expect(job.idleMs()).toBeGreaterThanOrEqual(3_000);
		expect(lines).toEqual(["job failed"]);

		failing = false;
		const seen = runs;
		await until(() => runs >= seen + 2);
		await job.stop(1_000);

		expect(job.idleMs()).toBeLessThan(2_000);
		expect(lines).toEqual(["job failed", "job recovered"]);
	});

	test.each([
		["AppError", new TransientError(), { "err.code": "unavailable" }],
		["그 밖의 오류", new RangeError("x"), { error: "RangeError" }],
	])("실패 로그의 오류 필드(%s)", async (_label, thrown, field) => {
		const logged: unknown[] = [];
		const job = new JobLoopComponent({
			name: "j",
			intervalMs: IDLE_INTERVAL_MS,
			log: { info: () => {}, error: (_msg, fields) => logged.push(fields) },
			run: async () => {
				throw thrown;
			},
		});
		await job.start();
		await until(() => logged.length === 1);
		await job.stop(1_000);

		expect(logged).toEqual([{ job: "j", ...field }]);
	});

	test("정지는 진행 중인 실행을 기다리고 stopping 을 알린다", async () => {
		const gate = deferred();
		let stoppingSeen = false;
		let finished = false;
		const job = new JobLoopComponent({
			name: "j",
			intervalMs: IDLE_INTERVAL_MS,
			log: quiet,
			run: async (stopping) => {
				await gate.promise;
				stoppingSeen = stopping();
				finished = true;
			},
		});
		await job.start();
		const stopped = job.stop(5_000);
		gate.resolve();
		await stopped;

		expect({ stoppingSeen, finished }).toEqual({
			stoppingSeen: true,
			finished: true,
		});
	});

	test("기한이 지나면 끝나지 않은 실행을 두고 돌아온다", async () => {
		const job = new JobLoopComponent({
			name: "j",
			intervalMs: IDLE_INTERVAL_MS,
			log: quiet,
			run: () => new Promise<void>(() => {}),
		});
		await job.start();

		await job.stop(20);
	});
});
