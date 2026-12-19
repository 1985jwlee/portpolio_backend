import { describe, expect, test } from "bun:test";
import { ME_ANONYMOUS, ME_SIGNED_IN, SCENES } from "./screenshots.ts";

// 웹 쪽 `parseMe` 는 scripts 프로젝트 밖 파일이라 정적 import 를 쓰지 않고(읽기만 한다) 실행 시점에 불러온다.
const ME_MODULE = "../apps/web/src/lib/me.ts";

async function loadParseMe(): Promise<(body: unknown) => unknown> {
	const mod: unknown = await import(ME_MODULE);
	const parseMe =
		typeof mod === "object" && mod !== null
			? (mod as Record<string, unknown>).parseMe
			: undefined;
	if (typeof parseMe !== "function") throw new Error("parseMe 를 찾지 못했다");
	return (body) => parseMe(body);
}

describe("촬영용 고정 /api/me 응답", () => {
	test.each([
		["익명", ME_ANONYMOUS],
		["로그인", ME_SIGNED_IN],
	])("%s 응답은 화면의 parseMe 가 그대로 받는다", async (_name, body) => {
		const parseMe = await loadParseMe();
		expect(parseMe(body)).toEqual(body);
	});

	test("장면 세 개, 파일 이름이 겹치지 않고 모두 기대 문구가 있다", () => {
		expect(SCENES).toHaveLength(3);
		expect(new Set(SCENES.map((s) => s.file)).size).toBe(3);
		expect(SCENES.every((s) => s.expectText.length > 0)).toBe(true);
	});
});
