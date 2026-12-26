// 주기 작업 컴포넌트(phase 30) — 실행이 끝난 뒤 쉬고 다시 돈다(겹치지 않는다). 작업의 내용과 헬스 판정은 호출 쪽 몫이다.
import { AppError } from "@pf/kernel";
import type { Component, LifecycleLog } from "./component.ts";

export type JobLoopOptions = {
	readonly name: string;
	readonly intervalMs: number;
	/** 한 번의 실행. `stopping()` 이 참이 되면 새 일을 시작하지 않고 돌아와야 한다. */
	readonly run: (stopping: () => boolean) => Promise<void>;
	readonly log: LifecycleLog;
	/** 단조 시계(ms). */
	readonly nowMs?: () => number;
};

export class JobLoopComponent implements Component {
	readonly name: string;
	readonly phase = 30;
	readonly #options: JobLoopOptions;
	readonly #nowMs: () => number;
	#stopping = false;
	#wakeRequested = false;
	#interrupt: (() => void) | undefined;
	#loop: Promise<void> | undefined;
	#lastSuccessMs: number | undefined;
	#failing = false;

	constructor(options: JobLoopOptions) {
		this.name = options.name;
		this.#options = options;
		this.#nowMs = options.nowMs ?? (() => performance.now());
	}

	async start(): Promise<void> {
		this.#lastSuccessMs = this.#nowMs();
		this.#loop = this.#repeat();
	}

	/** 쉬는 중이면 바로 돌고, 도는 중이면 끝난 뒤 바로 한 번 더 돈다. */
	wake(): void {
		this.#wakeRequested = true;
		this.#interrupt?.();
	}

	/** 마지막으로 던지지 않고 끝난 실행부터 지난 시간. 아직 없으면 시작 시각부터이고, 시작 전이면 0 이다. */
	idleMs(): number {
		return this.#lastSuccessMs === undefined
			? 0
			: this.#nowMs() - this.#lastSuccessMs;
	}

	async stop(deadlineMs: number): Promise<void> {
		this.#stopping = true;
		this.#interrupt?.();
		let timer: ReturnType<typeof setTimeout> | undefined;
		const deadline = new Promise<void>((resolve) => {
			timer = setTimeout(resolve, deadlineMs);
		});
		await Promise.race([this.#loop, deadline]);
		clearTimeout(timer);
	}

	async #repeat(): Promise<void> {
		while (!this.#stopping) {
			this.#wakeRequested = false;
			await this.#runOnce();
			if (!this.#stopping && !this.#wakeRequested) {
				await this.#rest();
			}
		}
	}

	// 로그는 성공↔실패가 바뀔 때만 남긴다 — DB 가 멈추면 주기마다 같은 줄이 쌓인다.
	async #runOnce(): Promise<void> {
		const { run, log } = this.#options;
		try {
			await run(() => this.#stopping);
			this.#lastSuccessMs = this.#nowMs();
			if (this.#failing) {
				this.#failing = false;
				log.info("job recovered", { job: this.name });
			}
		} catch (error) {
			if (!this.#failing) {
				this.#failing = true;
				// 메시지는 싣지 않는다 — 드라이버 오류의 메시지에는 바인드 값이 있다.
				log.error("job failed", { job: this.name, ...errorField(error) });
			}
		}
	}

	#rest(): Promise<void> {
		return new Promise((resolve) => {
			const done = () => {
				clearTimeout(timer);
				this.#interrupt = undefined;
				resolve();
			};
			const timer = setTimeout(done, this.#options.intervalMs);
			this.#interrupt = done;
		});
	}
}

/** `err.code` 는 AppError 코드 전용이다 — 그 밖의 오류는 이름만 남긴다. */
function errorField(error: unknown): Record<string, string> {
	if (error instanceof AppError) {
		return { "err.code": error.code };
	}
	return { error: error instanceof Error ? error.name : typeof error };
}
