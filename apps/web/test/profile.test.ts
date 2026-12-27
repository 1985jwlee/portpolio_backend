import { describe, expect, test } from "bun:test";
import { updateDisplayName } from "../src/lib/profile.ts";
import { serverApi } from "../src/server/api.ts";

const INTENT = { key: "key-1", input: { displayName: "새이름" } };

async function put(respond: () => Response) {
	const seen: {
		method: string;
		path: string;
		key: string | null;
		body: unknown;
	}[] = [];
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (request) => {
			seen.push({
				method: request.method,
				path: new URL(request.url).pathname,
				key: request.headers.get("idempotency-key"),
				body: await request.json(),
			});
			return respond();
		},
	});
	try {
		const result = await updateDisplayName(
			serverApi(`http://127.0.0.1:${server.port}`),
			INTENT,
		);
		return { result, seen };
	} finally {
		await server.stop(true);
	}
}

describe("updateDisplayName", () => {
	test("키와 JSON 을 실은 PUT 이다", async () => {
		const { result, seen } = await put(() => Response.json({}));
		expect(result).toEqual({ ok: true });
		expect(seen).toEqual([
			{
				method: "PUT",
				path: "/api/me/profile",
				key: "key-1",
				body: { displayName: "새이름" },
			},
		]);
	});

	test.each([
		[400, "invalid_display_name", { rule: "invisible" }],
		[429, "rate_limited", { retryAfterSeconds: 9 }],
	])("%i 은 실패의 세부를 넘긴다", async (status, code, details) => {
		const { result } = await put(() =>
			Response.json({ error: { code, details } }, { status }),
		);
		expect(result).toMatchObject({
			ok: false,
			failure: { status, code, ...details },
		});
	});

	test("연결 실패는 응답 없음", async () => {
		const result = await updateDisplayName(
			serverApi("http://127.0.0.1:1"),
			INTENT,
		);
		expect(result).toMatchObject({ ok: false, failure: { status: undefined } });
	});
});
