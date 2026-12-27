// api 의 실패 응답을 화면이 판단할 수 있는 모양으로 좁힌다. 계약: docs/design/03-api-contract.md 의 오류 본문.
// nginx 의 429 처럼 JSON 이 아닌 본문은 HTTP 상태만으로 분류한다.

export type ApiFailure = {
	/** `undefined` 면 응답을 받지 못한 것이다. */
	readonly status: number | undefined;
	readonly code: string | undefined;
	readonly rule?: string;
	readonly reason?: string;
	readonly retryAfterSeconds?: number;
	readonly traceId?: string;
};

const DEFAULT_RETRY_AFTER_SECONDS = 5;
const MAX_QUERY_RETRIES = 2;

function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null
		? (value as Record<string, unknown>)
		: {};
}

function text(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function seconds(value: unknown): number | undefined {
	const parsed = typeof value === "string" ? Number(value) : value;
	return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0
		? Math.ceil(parsed)
		: undefined;
}

export function toApiFailure(input: {
	status: number;
	value: unknown;
	headers: Headers | undefined;
}): ApiFailure {
	const error = asRecord(asRecord(input.value).error);
	const details = asRecord(error.details);
	const rule = text(details.rule);
	const reason = text(details.reason);
	const traceId = text(error.traceId);
	const retryAfterSeconds =
		seconds(details.retryAfterSeconds) ??
		seconds(input.headers?.get("retry-after")) ??
		(input.status === 429 ? DEFAULT_RETRY_AFTER_SECONDS : undefined);
	return {
		status: input.status,
		code: text(error.code),
		...(rule !== undefined && { rule }),
		...(reason !== undefined && { reason }),
		...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
		...(traceId !== undefined && { traceId }),
	};
}

export function networkFailure(): ApiFailure {
	return { status: undefined, code: undefined };
}

/**
 * Eden 결과에서 실패를 뽑는다. Eden 은 연결 실패에도 503 을 채워 돌려주므로
 * 응답 객체가 있는지로 "받지 못함"을 가른다.
 */
export function failureOf(result: {
	readonly status: number;
	readonly error: { readonly value: unknown } | null;
	readonly response: Response | undefined;
}): ApiFailure {
	return result.response === undefined
		? networkFailure()
		: toApiFailure({
				status: result.status,
				value: result.error?.value,
				headers: result.response.headers,
			});
}

/**
 * 서버가 처리했는지 알 수 없는 실패. 응답이 없거나 5xx(쓰기 잠금 제외)이거나,
 * 성공 상태인데 본문을 읽지 못한 경우다.
 */
export function isUnknownOutcome(failure: ApiFailure): boolean {
	return (
		failure.status === undefined ||
		failure.status < 400 ||
		(failure.status >= 500 && failure.code !== "write_locked")
	);
}

/** Query 가 실패로 인식하게 던지는 용도. */
export class ApiRequestError extends Error {
	readonly failure: ApiFailure;

	constructor(failure: ApiFailure) {
		super(`api request failed: ${failure.status ?? "no response"}`);
		this.name = "ApiRequestError";
		this.failure = failure;
	}
}

/** 조회의 재시도 규칙 — 답을 못 받았거나 5xx 일 때만 2번. 4xx 는 다시 물어도 같다. */
export function shouldRetryQuery(failureCount: number, error: Error): boolean {
	return (
		failureCount < MAX_QUERY_RETRIES &&
		error instanceof ApiRequestError &&
		isUnknownOutcome(error.failure)
	);
}
