import { describe, expect, test } from "bun:test";
import { parseLine, toEvent } from "./parse.ts";

describe("parseLine", () => {
	test("pfc logs 접두를 떼고 app 줄을 알아본다", () => {
		const r = parseLine('api-1  | {"level":"error","msg":"x","app":"api"}');
		expect(r.source).toBe("app");
		expect(r.service).toBe("api");
	});
	test("nginx 줄과 JSON 아닌 줄을 가른다", () => {
		expect(
			parseLine('{"ts":"t","status":502,"uri":"/x","rid":"r"}').source,
		).toBe("nginx");
		expect(parseLine("not json")).toEqual({ source: "other" });
		expect(parseLine('{"a":1}').source).toBe("other");
	});
	test("시각 형식이 아니면 버리고 스택은 unexpected 만 앞 5프레임을 싣는다", () => {
		const stack = [
			"Error: boom",
			...Array.from({ length: 8 }, (_, i) => `    at f${i} (a.ts:1:1)`),
		].join("\n");
		const e = toEvent(
			parseLine(
				JSON.stringify({
					level: "error",
					msg: "m",
					app: "api",
					ts: "아무말",
					"err.kind": "unexpected",
					"err.stack": stack,
				}),
			),
		);
		expect(e?.ts).toBeUndefined();
		expect(e?.stack).toHaveLength(5);
		const d = toEvent(
			parseLine(
				JSON.stringify({
					level: "error",
					msg: "m",
					app: "api",
					"err.kind": "domain",
					"err.stack": stack,
				}),
			),
		);
		expect(d?.stack).toEqual([]);
	});
	test("경로는 route 템플릿을 쓰고, 없으면 옛 형식의 path 를 쓴다", () => {
		const at = (extra: Record<string, unknown>) =>
			toEvent(
				parseLine(
					JSON.stringify({ level: "error", msg: "m", app: "api", ...extra }),
				),
			)?.path;
		expect(at({ route: "/api/entries/:id" })).toBe("/api/entries/:id");
		expect(at({ path: "/api/me" })).toBe("/api/me");
	});
});
