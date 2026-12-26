// api 의 라우트 등록(조립 — B13: 앱의 비조립 코드는 모듈 구현을 임포트하지 않는다). 헬스 둘과 identity·guestbook 라우트를 등록한다.
import { STATUS_CODES } from "node:http";
import { InvalidDisplayNameError } from "@pf/identity";
import {
	AppError,
	RateLimitedError,
	RequestInProgressError,
	ValidationError,
	WriteLockedError,
} from "@pf/kernel";
import type { HealthRegistry, RequestLogger } from "@pf/observability";
import { type HealthReport, httpStatusOf } from "@pf/observability";
import type { DISPLAY_NAME_RULES, ErrorBody } from "@pf/protocol";
import { Elysia } from "elysia";
import { isRateLimitReport } from "./guards.ts";
import {
	createGuestbookRoutes,
	type GuestbookRouteDeps,
} from "./guestbook-routes.ts";
import {
	createIdentityRoutes,
	type IdentityRouteDeps,
} from "./identity-routes.ts";

export type ApiAppDeps = {
	readonly health: HealthRegistry;
	readonly requests: RequestLogger;
	/** 지금 요청의 trace_id — 오류 본문에 싣는다. */
	readonly traceId: () => string;
	/** identity 라우트가 쓰는 deps — 기동 뒤에야 만들어지므로 요청마다 꺼낸다. */
	readonly identity: () => IdentityRouteDeps;
	readonly guestbook: () => GuestbookRouteDeps;
};

// `type` 은 본문 스키마가 먼저 막아 공개 목록에 없다. 도메인에만 규칙이 늘면 아래 대입이 컴파일되지 않는다.
type PublicDisplayNameRule = (typeof DISPLAY_NAME_RULES)[number] | "type";

/** 공용 오류 봉투(@pf/protocol ErrorBody)로 만든 응답. */
export function errorResponse(
	status: number,
	code: string,
	message: string,
	traceId: string,
	extra?: {
		readonly details?: unknown;
		readonly headers?: Readonly<Record<string, string>>;
	},
): Response {
	const body: ErrorBody = {
		error: {
			code,
			message,
			traceId,
			...(extra?.details === undefined ? {} : { details: extra.details }),
		},
	};
	return Response.json(
		body,
		extra?.headers === undefined
			? { status }
			: { status, headers: extra.headers },
	);
}

// 429 — 보고서가 있으면 Retry-After 와 RateLimit-* 헤더를 싣는다. 본문 details 는 retryAfterSeconds 하나뿐이다.
function rateLimitedResponse(
	error: RateLimitedError,
	traceId: string,
): Response {
	const report = error.details;
	if (!isRateLimitReport(report)) {
		return errorResponse(
			error.httpStatus,
			error.code,
			STATUS_CODES[error.httpStatus] ?? "Error",
			traceId,
		);
	}
	return errorResponse(
		error.httpStatus,
		error.code,
		STATUS_CODES[error.httpStatus] ?? "Error",
		traceId,
		{
			details: { retryAfterSeconds: report.retryAfterSeconds },
			headers: {
				"Retry-After": String(report.retryAfterSeconds),
				"RateLimit-Limit": String(report.limit),
				"RateLimit-Remaining": String(report.remaining),
				"RateLimit-Reset": String(report.resetSeconds),
			},
		},
	);
}

// 503 — 잠금 사유는 있을 때만 싣는다.
function writeLockedResponse(
	error: WriteLockedError,
	traceId: string,
): Response {
	const reason = (error.details as { reason?: unknown } | undefined)?.reason;
	return errorResponse(
		error.httpStatus,
		error.code,
		STATUS_CODES[error.httpStatus] ?? "Error",
		traceId,
		{
			...(typeof reason === "string" && { details: { reason } }),
			headers: { "Retry-After": "60" },
		},
	);
}

function reportResponse(report: HealthReport): Response {
	return Response.json(report, { status: httpStatusOf(report) });
}

/** 앱의 타입 — web 의 Eden 클라이언트가 타입으로만 가져간다(`@pf/api/app`). */
export type App = ReturnType<typeof createApiApp>;

/** 네트워크를 열지 않는 Elysia 앱 — `handle(request)` 로 부른다. 서버·시험이 같은 앱을 쓴다. `onError` 를 먼저 등록한 뒤 identity 라우트를 `use` 해야 그 경로의 throw 를 받는다(Elysia 1.4.34 실측). */
export function createApiApp(deps: ApiAppDeps) {
	const { health, requests, traceId, identity, guestbook } = deps;
	return new Elysia()
		.onTransform(({ request, route }) => {
			// 검증보다 먼저 돌아 스키마 400 도 템플릿을 남긴다(본문 파싱 실패는 아래 onError 가 남긴다). 구조 분해로 받아야 Elysia 가 본문까지 쓴다고 추론하지 않는다.
			requests.recordRoute(request, route);
		})
		.onError(({ code, error: raised, request, route }) => {
			if (code === "NOT_FOUND") {
				return errorResponse(404, "not_found", "Not Found", traceId());
			}
			// 본문 파싱 실패는 onTransform 전에 끊긴다 — 매칭된 템플릿을 여기서도 남긴다.
			requests.recordRoute(request, route);
			// 스키마 검증 실패 — Elysia 의 메시지·값은 입력을 메아리치므로 cause 로만 남기고 분류된 400 으로 바꾼다.
			const error =
				code === "VALIDATION" || code === "PARSE"
					? new ValidationError({ cause: raised })
					: raised;
			if (error instanceof AppError) {
				// 분류된 오류 — 상태·코드는 표가 정하고 본문에는 상태 문구만 싣는다. details 를 통째로 내보내지 않고, 예외는 셋뿐이다 — 429 의 retryAfterSeconds, 쓰기 잠금 503 의 reason, 표시 이름 400 의 rule.
				requests.recordFailure(request, error);
				if (error instanceof RateLimitedError) {
					return rateLimitedResponse(error, traceId());
				}
				if (error instanceof WriteLockedError) {
					return writeLockedResponse(error, traceId());
				}
				if (error instanceof InvalidDisplayNameError) {
					// 타입이 있는 필드 하나만 골라 싣는다 — 화면이 어긴 규칙을 집어 보인다.
					const rule: PublicDisplayNameRule = error.rule;
					return errorResponse(
						error.httpStatus,
						error.code,
						STATUS_CODES[error.httpStatus] ?? "Error",
						traceId(),
						{ details: { rule } },
					);
				}
				return errorResponse(
					error.httpStatus,
					error.code,
					STATUS_CODES[error.httpStatus] ?? "Error",
					traceId(),
					// 같은 키의 첫 요청이 아직 끝나지 않았다 — 클라이언트가 잠시 뒤 다시 보내게 한다(03 §3).
					error instanceof RequestInProgressError
						? { headers: { "Retry-After": "1" } }
						: undefined,
				);
			}
			// 라우터가 삼킨 처리되지 않은 오류 — 종료 로그가 err.* 를 싣도록 알리고 본문에는 내용을 싣지 않는다.
			requests.recordFailure(request, error);
			return errorResponse(
				500,
				"internal_error",
				"Internal Server Error",
				traceId(),
			);
		})
		.use(createIdentityRoutes(identity, traceId))
		.use(createGuestbookRoutes(guestbook, traceId))
		.get("/healthz", async () => reportResponse(await health.liveness()))
		.get("/readyz", async () => reportResponse(await health.readiness()));
}
