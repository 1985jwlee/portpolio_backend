// BFF: 경로·본문을 그대로 api 로 옮긴다. 엔드포인트가 늘어도 이 파일은 안 바뀐다.
// 허용 목록 밖 헤더는 옮기지 않고, 브라우저가 안 보낸 content-type 을 만들지 않는다.
const API = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4101";
const REQUEST = ["cookie", "origin", "referer", "content-type", "idempotency-key", "x-request-id"];
const RESPONSE = ["content-type", "cache-control", "location", "retry-after", "idempotency-replayed",
	"ratelimit-limit", "ratelimit-remaining", "ratelimit-reset"];

async function forward(request: Request): Promise<Response> {
	const { pathname, search } = new URL(request.url);
	const headers = new Headers();
	for (const name of REQUEST) {
		const value = request.headers.get(name);
		if (value !== null) headers.set(name, value);
	}
	const hasBody = request.method !== "GET" && request.method !== "HEAD";
	const body = hasBody ? await request.arrayBuffer() : null;
	let upstream: Response;
	try {
		upstream = await fetch(new URL(pathname + search, API), {
			method: request.method,
			headers,
			body,
			redirect: "manual",
		});
	} catch {
		// nginx 의 @api_unavailable 과 같은 모양.
		return Response.json(
			{ error: { code: "unavailable", message: "Service temporarily unavailable" } },
			{ status: 503 },
		);
	}
	const out = new Headers();
	for (const name of RESPONSE) {
		const value = upstream.headers.get(name);
		if (value !== null) out.set(name, value);
	}
	for (const cookie of upstream.headers.getSetCookie()) out.append("set-cookie", cookie);
	return new Response(upstream.body, { status: upstream.status, headers: out });
}

export { forward as DELETE, forward as GET, forward as PATCH, forward as POST, forward as PUT };
