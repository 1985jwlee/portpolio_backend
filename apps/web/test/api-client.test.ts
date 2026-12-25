import { afterAll, describe, expect, test } from "bun:test";
import { MapEnvSource } from "@pf/config";
import { browserApi } from "../src/lib/api.ts";
import { serverApi } from "../src/server/api.ts";
import { readApiInternalUrl } from "../src/server/config.ts";

const ISO = "2026-01-02T03:04:05.000Z";
const server = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	fetch: () =>
		Response.json({
			kind: "user",
			displayName: ISO,
			isAdmin: false,
			writeLocked: false,
		}),
});
const origin = `http://127.0.0.1:${server.port}`;

afterAll(async () => {
	await server.stop(true);
});

describe("날짜 모양 문자열을 바꾸지 않는다", () => {
	test("서버 클라이언트", async () => {
		const { data } = await serverApi(origin).me.get();
		expect(data?.displayName).toBe(ISO);
	});

	test("브라우저 클라이언트", async () => {
		const before = Reflect.get(globalThis, "window") as unknown;
		Reflect.set(globalThis, "window", { location: { origin } });
		try {
			const { data } = await browserApi().me.get();
			expect(data?.displayName).toBe(ISO);
		} finally {
			Reflect.set(globalThis, "window", before);
		}
	});
});

describe("API_INTERNAL_URL", () => {
	test("없으면 compose 의 api 주소", () => {
		expect(readApiInternalUrl(new MapEnvSource({}))).toBe("http://api:3001");
	});

	test("URL 이 아니면 던진다", () => {
		expect(() =>
			readApiInternalUrl(new MapEnvSource({ API_INTERNAL_URL: "not a url" })),
		).toThrow();
	});
});
