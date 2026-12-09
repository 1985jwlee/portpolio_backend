// api 의 라우트 등록(조립 — B13: 앱의 비조립 코드는 모듈 구현을 임포트하지 않는다). 헬스 둘과 identity 라우트(/api/me)를 등록한다.
import { STATUS_CODES } from "node:http";
import { AppError } from "@pf/kernel";
import type { HealthRegistry, RequestLogger } from "@pf/observability";
import { type HealthReport, httpStatusOf } from "@pf/observability";
import type { ErrorBody } from "@pf/protocol";
import { Elysia } from "elysia";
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
};

/** 공용 오류 봉투(@pf/protocol ErrorBody)로 만든 응답. */
export function errorResponse(
	status: number,
	code: string,
	message: string,
	traceId: string,
): Response {
	const body: ErrorBody = { error: { code, message, traceId } };
	return Response.json(body, { status });
}

function reportResponse(report: HealthReport): Response {
	return Response.json(report, { status: httpStatusOf(report) });
}

/** 네트워크를 열지 않는 Elysia 앱 — `handle(request)` 로 부른다. 서버·시험이 같은 앱을 쓴다. `onError` 를 먼저 등록한 뒤 identity 라우트를 `use` 해야 그 경로의 throw 를 받는다(Elysia 1.4.30 실측). */
export function createApiApp(deps: ApiAppDeps) {
	const { health, requests, traceId, identity } = deps;
	return new Elysia()
		.onError(({ code, error, request }) => {
			if (code === "NOT_FOUND") {
				return errorResponse(404, "not_found", "Not Found", traceId());
			}
			if (error instanceof AppError) {
				// 분류된 오류 — 상태·코드는 표가 정하고 본문에는 상태 문구만 싣는다(error.message·details 는 싣지 않는다).
				requests.recordFailure(request, error);
				return errorResponse(
					error.httpStatus,
					error.code,
					STATUS_CODES[error.httpStatus] ?? "Error",
					traceId(),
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
		.get("/healthz", async () => reportResponse(await health.liveness()))
		.get("/readyz", async () => reportResponse(await health.readiness()));
}
