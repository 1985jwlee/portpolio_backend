// dev-proxy — 로컬 실기 검증용 같은 출처 프록시. `infra/nginx/conf.d/pf.conf:77-112` 의 **경로 규칙만** 흉내 낸다.
// 사용: `bun --env-file=.env.dev scripts/dev-proxy.ts` — API_PORT(3001)·WEB_PORT(3000)·PROXY_PORT(8080), 바인드 127.0.0.1.
// 보안 헤더·limit_req 는 흉내 내지 않는다(로컬 판정 대상 아님). nginx 가 아니므로 이것으로 프록시 설정을 검증했다고 말하지 않는다.

export type Route = "api" | "web" | "blocked";

// pf.conf:77 — 내부 경로는 외부에서 404(대소문자 무시, 후행 슬래시 포함).
const BLOCKED = /^\/(healthz|readyz|metrics)(\/|$)/i;

/** 경로 하나가 어느 상류로 가는지. `/api` 가 아니라 `/api/` 접두여야 `/apiary` 가 웹으로 간다. */
export function routeFor(pathname: string): Route {
	if (BLOCKED.test(pathname)) return "blocked";
	if (pathname.startsWith("/api/")) return "api";
	return "web";
}

function portFrom(
	env: Record<string, string | undefined>,
	key: string,
	fallback: number,
): number {
	const raw = env[key];
	if (raw === undefined || raw === "") return fallback;
	const port = Number(raw);
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error(`${key} 가 포트 번호가 아니다`);
	}
	return port;
}

/** 상류로 넘길 헤더 — 들어온 헤더를 복사해 nginx 가 덮는 값만 바꾼다. */
export function upstreamHeaders(incoming: Headers): Headers {
	const headers = new Headers(incoming);
	headers.delete("x-forwarded-for"); // pf.conf:73 — 빈 값으로 덮는 것과 같다
	// pf.conf:74 의 $request_id 와 같은 모양(16진 32자) — 다른 모양이면 api 가 버리고 새로 발급한다.
	headers.set("x-request-id", crypto.randomUUID().replaceAll("-", ""));
	headers.set("accept-encoding", "identity"); // Bun fetch 의 자동 해제와 헤더가 어긋나지 않게
	return headers;
}

/** 요청 한 건을 상류로 넘긴다. api·web 은 `X-Forwarded-*` 를 읽지 않으므로(보고서 근거) 넣지 않는다. */
async function forward(
	req: Request,
	upstreamOrigin: string,
): Promise<Response> {
	const url = new URL(req.url);
	const headers = upstreamHeaders(req.headers);
	const hasBody = req.method !== "GET" && req.method !== "HEAD";
	try {
		const upstream = await fetch(
			`${upstreamOrigin}${url.pathname}${url.search}`,
			{
				method: req.method,
				headers,
				body: hasBody ? req.body : null,
				redirect: "manual",
			},
		);
		// Headers 복사는 여러 Set-Cookie 를 각각 보존한다.
		return new Response(upstream.body, {
			status: upstream.status,
			statusText: upstream.statusText,
			headers: new Headers(upstream.headers),
		});
	} catch {
		return Response.json({ error: "upstream_unavailable" }, { status: 502 });
	}
}

function main(env: Record<string, string | undefined>): void {
	const apiOrigin = `http://127.0.0.1:${portFrom(env, "API_PORT", 3001)}`;
	const webOrigin = `http://127.0.0.1:${portFrom(env, "WEB_PORT", 3000)}`;
	const port = portFrom(env, "PROXY_PORT", 8080);
	Bun.serve({
		hostname: "127.0.0.1",
		port,
		fetch(req) {
			const route = routeFor(new URL(req.url).pathname);
			if (route === "blocked")
				return new Response("Not Found", { status: 404 });
			return forward(req, route === "api" ? apiOrigin : webOrigin);
		},
	});
	console.log(`dev-proxy 준비: http://127.0.0.1:${port}`);
}

if (import.meta.main) main(process.env);
