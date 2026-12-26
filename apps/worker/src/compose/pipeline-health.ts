// 전달 파이프라인의 헬스 판정(D11·D14). 실패 문구에는 작업 이름이나 초·건수만 적는다.
import type { CheckResult } from "@pf/observability";
import type { PipelineJob } from "./pipeline.ts";

/**
 * 한 번도 성공적으로 끝나지 않은 채 `max(3 × 주기, 임대)` 를 넘긴 작업이 있으면 실패다(D11).
 * 던지고 끝난 실행은 `idleMs` 를 되돌리지 않는다.
 */
export function checkJobs(
	jobs: readonly PipelineJob[],
	leaseSeconds: number,
): CheckResult {
	const stalled = jobs
		.filter(
			({ job, intervalMs }) =>
				job.idleMs() > Math.max(3 * intervalMs, leaseSeconds * 1000),
		)
		.map(({ job }) => job.name);
	return stalled.length === 0
		? { status: "ok" }
		: { status: "fail", detail: `stalled: ${stalled.join(", ")}` };
}

/** `query` 가 한도 안에 끝나지 않으면 실패로 본다 — healthz 가 DB 에 붙잡히지 않는다. */
export async function checkWithin(
	timeoutMs: number,
	query: () => Promise<CheckResult>,
): Promise<CheckResult> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const expired = new Promise<CheckResult>((resolve) => {
		timer = setTimeout(
			() => resolve({ status: "fail", detail: "timeout" }),
			timeoutMs,
		);
	});
	try {
		return await Promise.race([query(), expired]);
	} finally {
		clearTimeout(timer);
	}
}
