// BFF 전달자 — `/api/*` 요청을 api 로 넘긴다(ADR-055). 인가·Origin·속도 제한은 판정하지 않고 상류의 답을 그대로 돌려준다.
// 본문 크기 한도는 두지 않는다 — web 에는 nginx(`client_max_body_size 16k`)를 거쳐야만 닿는다.
import { apiInternalUrl } from "./config.ts";

const REQUEST_HEADERS = [
	"cookie",
	"origin",
	"referer",
	"content-type",
	"idempotency-key",
	"x-request-id",
] as const;

// `set-cookie` 는 줄마다 따로 붙여야 해서 이 목록에 넣지 않는다.
const RESPONSE_HEADERS = [
	"content-type",
	"cache-control",
	"location",
	"retry-after",
	"ratelimit-limit",
	"ratelimit-remaining",
	"ratelimit-reset",
	"idempotency-replayed",
	"x-trace-id",
] as const;

const DEADLINE_MS = 15_000;

// 실패 로그의 `route` — 실제 경로는 식별자·토큰이 섞일 수 있어 싣지 않고 이 전달자가 맞는 라우트 템플릿을 쓴다(ADR-027).
const ROUTE_TEMPLATE = "/api/[...path]";
// nginx `$request_id` 모양. api 의 `resolveRequestId` 와 같은 규칙이다 — web 은 modules 를 임포트할 수 없다(B8-web).
const REQUEST_ID_PATTERN = /^[0-9a-f]{32}$/;

export function logRequestId(header: string | null): string {
	return header !== null && REQUEST_ID_PATTERN.test(header)
		? header
		: crypto.randomUUID();
}

export type ForwardOptions = {
	readonly baseUrl?: string;
	readonly fetch?: typeof fetch;
	readonly deadlineMs?: number;
};

export async function forwardToApi(
	request: Request,
	options: ForwardOptions = {},
): Promise<Response> {
	const { pathname, search } = new URL(request.url);
	try {
		const { origin } = new URL(options.baseUrl ?? apiInternalUrl());
		const headers = new Headers();
		for (const name of REQUEST_HEADERS) {
			const value = request.headers.get(name);
			if (value !== null) {
				headers.set(name, value);
			}
		}
		const hasBody = request.method !== "GET" && request.method !== "HEAD";
		// 문자열로 잇는다 — `//host` 꼴 경로를 상대 URL 로 풀면 상류의 호스트가 바뀐다.
		const upstream = await (options.fetch ?? fetch)(
			`${origin}${pathname}${search}`,
			{
				method: request.method,
				headers,
				body: hasBody ? await request.arrayBuffer() : null,
				redirect: "manual",
				signal: AbortSignal.any([
					AbortSignal.timeout(options.deadlineMs ?? DEADLINE_MS),
					request.signal,
				]),
			},
		);
		const forwarded = new Headers();
		for (const name of RESPONSE_HEADERS) {
			const value = upstream.headers.get(name);
			if (value !== null) {
				forwarded.set(name, value);
			}
		}
		for (const line of upstream.headers.getSetCookie()) {
			forwarded.append("set-cookie", line);
		}
		// 본문을 여기서 다 읽는다 — 읽는 중의 끊김·마감도 503 으로 접힌다.
		const body = await upstream.arrayBuffer();
		return new Response(body.byteLength === 0 ? null : body, {
			status: upstream.status,
			headers: forwarded,
		});
	} catch (error) {
		// 사용자가 먼저 끊었으면 받을 사람이 없다 — 실패로 남기지 않는다.
		if (!request.signal.aborted) {
			// 질의·쿠키·본문은 적지 않는다(콜백 질의에 OAuth `code` 가 있다).
			// 필드 이름은 공통 로그 규약(ADR-027)을 따른다 — 다르면 운영 로그 도구가 줄을 버린다.
			const code = (error as { code?: unknown } | null)?.code;
			console.error(
				JSON.stringify({
					ts: new Date().toISOString(),
					level: "error",
					msg: "bff upstream failed",
					app: "web",
					route: ROUTE_TEMPLATE,
					req_id: logRequestId(request.headers.get("x-request-id")),
					error: error instanceof Error ? error.name : typeof error,
					"err.code": typeof code === "string" ? code : undefined,
				}),
			);
		}
		// nginx 의 `@api_unavailable` 과 같은 본문이다.
		return Response.json(
			{
				error: {
					code: "unavailable",
					message: "Service temporarily unavailable",
				},
			},
			{ status: 503 },
		);
	}
}
