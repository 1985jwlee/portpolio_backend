import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { forwardToApi } from "../src/server/forward.ts";

const REQUEST_HEADERS = {
	cookie: "sid=a; oauth=b",
	origin: "http://evil.example",
	referer: "http://localhost:8080/x",
	"content-type": "application/json",
	"idempotency-key": "key-1",
	"x-request-id": "req-1",
};
const RESPONSE_HEADERS = {
	"content-type": "application/problem+json",
	"cache-control": "no-store",
	location: "https://github.com/login/oauth/authorize?state=s",
	"retry-after": "7",
	"ratelimit-limit": "10",
	"ratelimit-remaining": "0",
	"ratelimit-reset": "7",
	"idempotency-replayed": "true",
	"x-trace-id": "trace-1",
};
const COOKIES = [
	"a=1; Path=/; Expires=Thu, 01 Jan 2026 00:00:00 GMT",
	"b=2; Path=/api/auth",
];

type Seen = { method: string; path: string; headers: Headers; body: string };
const seen: Seen[] = [];

// 경로가 `/api/status/<코드>` 면 그 상태로, `/api/slow` 면 늦게 답한다.
const upstream = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	async fetch(request) {
		const { pathname, search } = new URL(request.url);
		seen.push({
			method: request.method,
			path: pathname + search,
			headers: request.headers,
			body: await request.text(),
		});
		if (pathname === "/api/slow") {
			await Bun.sleep(300);
		}
		const headers = new Headers(RESPONSE_HEADERS);
		headers.set("x-internal", "secret");
		for (const line of COOKIES) headers.append("set-cookie", line);
		const status = Number(pathname.split("/api/status/")[1] ?? 200);
		return new Response("body", { status, headers });
	},
});
const baseUrl = `http://127.0.0.1:${upstream.port}`;

afterAll(async () => {
	await upstream.stop(true);
});

const send = (path: string, init?: RequestInit) =>
	forwardToApi(new Request(`http://web.example${path}`, init), { baseUrl });

describe("요청 전달", () => {
	test.each(Object.entries(REQUEST_HEADERS))(
		"%s 를 원문 그대로 넘긴다",
		async (name, value) => {
			await send("/api/x", {
				method: "POST",
				headers: REQUEST_HEADERS,
				body: "{}",
			});
			expect(seen.at(-1)?.headers.get(name)).toBe(value);
		},
	);

	test("목록에 없는 헤더는 넘기지 않고 없는 content-type 을 만들지 않는다", async () => {
		await send("/api/x", {
			method: "POST",
			headers: {
				authorization: "Bearer t",
				"x-forwarded-for": "1.2.3.4",
				"x-trace-id": "t",
			},
			body: new Uint8Array([123, 125]),
		});
		const headers = seen.at(-1)?.headers;
		for (const name of [
			"authorization",
			"x-forwarded-for",
			"x-trace-id",
			"content-type",
		]) {
			expect(headers?.has(name)).toBe(false);
		}
		expect(seen.at(-1)?.body).toBe("{}");
	});

	test("메서드·인코딩된 경로·질의를 그대로 넘긴다", async () => {
		await send("/api/a%2Fb/%ED%95%9C?returnTo=%2Fa%20b&x=1&x=2", {
			method: "PUT",
			body: "z",
		});
		expect(seen.at(-1)).toMatchObject({
			method: "PUT",
			path: "/api/a%2Fb/%ED%95%9C?returnTo=%2Fa%20b&x=1&x=2",
			body: "z",
		});
	});
});

describe("응답 전달", () => {
	test.each(Object.entries(RESPONSE_HEADERS))(
		"%s 를 옮긴다",
		async (name, value) => {
			const response = await send("/api/x");
			expect(response.headers.get(name)).toBe(value);
		},
	);

	test("set-cookie 두 줄을 그대로, 목록에 없는 헤더는 버린다", async () => {
		const response = await send("/api/x");
		expect(response.headers.getSetCookie()).toEqual(COOKIES);
		expect(response.headers.has("x-internal")).toBe(false);
		expect(await response.text()).toBe("body");
	});

	test.each([302, 400, 403, 429])(
		"상태 %i 를 따라가거나 바꾸지 않는다",
		async (status) => {
			expect((await send(`/api/status/${status}`)).status).toBe(status);
		},
	);
});

describe("상류 실패", () => {
	const UNAVAILABLE = {
		error: { code: "unavailable", message: "Service temporarily unavailable" },
	};

	const RID = "0123456789abcdef0123456789abcdef";

	test.each([
		["닫힌 포트", { baseUrl: "http://127.0.0.1:1" }],
		["마감 초과", { baseUrl, deadlineMs: 30 }],
		["잘못된 설정", { baseUrl: "not a url" }],
	])(
		"%s 는 503 이고 실제 경로·질의·쿠키를 남기지 않는다",
		async (_name, options) => {
			const log = spyOn(console, "error").mockImplementation(() => {});
			try {
				const response = await forwardToApi(
					new Request("http://web.example/api/slow?code=oauth-code", {
						headers: { cookie: "sid=secret", "x-request-id": RID },
					}),
					options,
				);
				expect(response.status).toBe(503);
				expect(await response.json()).toEqual(UNAVAILABLE);
				expect(log).toHaveBeenCalledTimes(1);
				const line = String(log.mock.calls[0]?.[0]);
				expect(line).not.toContain("/api/slow");
				// 운영 로그 도구는 `level`·`msg` 가 있는 줄만 앱 로그로 읽는다(ADR-027 공통 필드).
				const record = JSON.parse(line);
				expect(record).toMatchObject({
					level: "error",
					app: "web",
					msg: "bff upstream failed",
					route: "/api/[...path]",
					req_id: RID,
				});
				expect(new Date(record.ts).toISOString()).toBe(record.ts);
				expect(line).not.toContain("oauth-code");
				expect(line).not.toContain("secret");
			} finally {
				log.mockRestore();
			}
		},
	);

	test.each([
		["없음", undefined],
		["임의 문자열", "sid=secret"],
		["대문자 16진", RID.toUpperCase()],
		["33자", `${RID}0`],
	])("요청 ID 가 %s 이면 받은 값 대신 새로 만든다", async (_name, value) => {
		const log = spyOn(console, "error").mockImplementation(() => {});
		try {
			await forwardToApi(
				new Request("http://web.example/api/x", {
					headers: value === undefined ? {} : { "x-request-id": value },
				}),
				{ baseUrl: "http://127.0.0.1:1" },
			);
			const { req_id } = JSON.parse(String(log.mock.calls[0]?.[0]));
			expect(req_id).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
		} finally {
			log.mockRestore();
		}
	});

	test("오류의 문자열 code 만 `err.code` 로 싣고 message 는 싣지 않는다", async () => {
		const log = spyOn(console, "error").mockImplementation(() => {});
		try {
			const failing = (async () => {
				throw Object.assign(new Error("http://api/?code=oauth-code"), {
					code: "ECONNREFUSED",
				});
			}) as unknown as typeof fetch;
			await forwardToApi(new Request("http://web.example/api/x"), {
				baseUrl,
				fetch: failing,
			});
			const line = String(log.mock.calls[0]?.[0]);
			expect(JSON.parse(line)["err.code"]).toBe("ECONNREFUSED");
			expect(line).not.toContain("oauth-code");
		} finally {
			log.mockRestore();
		}
	});

	test("사용자가 끊으면 상류 신호도 끊기고 실패로 남기지 않는다", async () => {
		const log = spyOn(console, "error").mockImplementation(() => {});
		try {
			const client = new AbortController();
			const started = Promise.withResolvers<AbortSignal>();
			const hanging = ((_url: string, init: RequestInit) => {
				const signal = init.signal as AbortSignal;
				started.resolve(signal);
				return new Promise<Response>((_resolve, reject) => {
					signal.addEventListener("abort", () => reject(signal.reason));
				});
			}) as unknown as typeof fetch;
			const pending = forwardToApi(
				new Request("http://web.example/api/x", { signal: client.signal }),
				{ baseUrl, fetch: hanging, deadlineMs: 500 },
			);
			const upstreamSignal = await started.promise;
			client.abort();
			expect(upstreamSignal.aborted).toBe(true);
			await pending;
			expect(log).not.toHaveBeenCalled();
		} finally {
			log.mockRestore();
		}
	});
});
