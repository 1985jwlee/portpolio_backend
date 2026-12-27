import { describe, expect, test } from "bun:test";
import { ApiRequestError } from "../src/lib/api-failure.ts";
import {
	fetchMe,
	loginErrorKey,
	loginHref,
	parseMe,
	signOut,
} from "../src/lib/me.ts";
import { serverApi } from "../src/server/api.ts";

describe("parseMe", () => {
	test("익명·사용자 계약 모양을 그대로 돌려주고 여분 필드는 버린다", () => {
		expect(
			parseMe({
				kind: "anonymous",
				displayName: "손님-1",
				isAdmin: false,
				writeLocked: false,
				extra: "x",
			}),
		).toEqual({
			kind: "anonymous",
			displayName: "손님-1",
			isAdmin: false,
			writeLocked: false,
		});
		expect(
			parseMe({
				kind: "user",
				userId: "u1",
				displayName: "kim",
				isAdmin: true,
				writeLocked: true,
				writeLockReason: "점검",
			}),
		).toEqual({
			kind: "user",
			userId: "u1",
			displayName: "kim",
			isAdmin: true,
			writeLocked: true,
			writeLockReason: "점검",
		});
	});

	test.each([
		[null],
		[{ kind: "robot", displayName: "a", isAdmin: false, writeLocked: false }],
		[{ kind: "user", isAdmin: false, writeLocked: false }],
		[{ kind: "user", displayName: "a", isAdmin: "yes", writeLocked: false }],
		[{ kind: "user", displayName: "a", isAdmin: false }],
	])("계약 밖 모양 %j 은 undefined", (body) => {
		expect(parseMe(body)).toBeUndefined();
	});
});

describe("loginHref", () => {
	test("returnTo 를 인코딩한다", () => {
		expect(loginHref("/a b?x=1")).toBe(
			"/api/auth/github?returnTo=%2Fa%20b%3Fx%3D1",
		);
	});
});

describe("loginErrorKey", () => {
	test("null 은 문구 없음, user_denied 는 취소 안내, 그 밖은 일반 실패", () => {
		expect(loginErrorKey(null)).toBeUndefined();
		expect(loginErrorKey("user_denied")).toBe("loginCancelled");
		expect(loginErrorKey("whatever")).toBe("loginFailed");
	});
});

/** 포트 0 의 흉내 상류를 띄우고 클라이언트를 건넨다. */
async function withUpstream<T>(
	respond: (request: Request) => Response,
	run: (api: ReturnType<typeof serverApi>) => Promise<T>,
): Promise<T> {
	const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: respond });
	try {
		return await run(serverApi(`http://127.0.0.1:${server.port}`));
	} finally {
		await server.stop(true);
	}
}

const ME = {
	kind: "user",
	displayName: "kim",
	isAdmin: false,
	writeLocked: false,
};

async function failureStatus(api: ReturnType<typeof serverApi>) {
	const error = await fetchMe(api).then(
		() => undefined,
		(thrown: unknown) => thrown,
	);
	expect(error).toBeInstanceOf(ApiRequestError);
	return (error as ApiRequestError).failure.status;
}

describe("fetchMe", () => {
	test("계약 모양의 200 은 내 정보를 돌려준다", async () => {
		expect(await withUpstream(() => Response.json(ME), fetchMe)).toEqual({
			kind: "user",
			displayName: "kim",
			isAdmin: false,
			writeLocked: false,
		});
	});

	test.each([
		["503", 503, () => Response.json({ error: {} }, { status: 503 })],
		["모양 다른 200", 200, () => Response.json({ kind: "user" })],
	])("%s 은 ApiRequestError", async (_name, status, respond) => {
		expect(await withUpstream(respond, failureStatus)).toBe(status);
	});

	test("깨진 JSON 도 ApiRequestError", async () => {
		const broken = () =>
			new Response("{", { headers: { "content-type": "application/json" } });
		await withUpstream(broken, failureStatus);
	});

	test("연결 실패는 응답 없음으로 분류한다", async () => {
		// 1번 포트에는 듣는 쪽이 없다.
		expect(
			await failureStatus(serverApi("http://127.0.0.1:1")),
		).toBeUndefined();
	});

	test("클라이언트가 던져도 응답 없음으로 접는다", async () => {
		const throwing = {
			me: { get: () => Promise.reject(new SyntaxError("bad json")) },
		} as unknown as ReturnType<typeof serverApi>;
		expect(await failureStatus(throwing)).toBeUndefined();
	});
});

describe("signOut", () => {
	test("POST 에 JSON 형식을 싣고 Idempotency-Key 는 넣지 않는다", async () => {
		// 서버가 멈추면 `Request` 의 값이 비므로 받는 자리에서 꺼낸다.
		const seen: { method: string; path: string; headers: Headers }[] = [];
		const done = await withUpstream((request) => {
			seen.push({
				method: request.method,
				path: new URL(request.url).pathname,
				headers: new Headers(request.headers),
			});
			return Response.json({});
		}, signOut);
		expect(done).toBe(true);
		expect(seen[0]?.method).toBe("POST");
		expect(seen[0]?.path).toBe("/api/auth/logout");
		expect(seen[0]?.headers.get("content-type")).toBe("application/json");
		expect(seen[0]?.headers.has("idempotency-key")).toBe(false);
	});

	test.each([
		[401, true],
		[403, false],
		[503, false],
	])("상태 %i 는 %p", async (status, expected) => {
		const respond = () => Response.json({ error: {} }, { status });
		expect(await withUpstream(respond, signOut)).toBe(expected);
	});
});
