import { describe, expect, test } from "bun:test";
import { FAULT_POINTS } from "../src/index.ts";

// F16 §13.6 본문에서 지점 이름을 직접 뽑는다 — 상수 목록과 문서가 갈라지면 이 시험이 실패한다.
const DOC = new URL(
	"../../../docs/design/features/16-cross-cutting.md",
	import.meta.url,
);
const POINT_NAME = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

async function documentedPoints(): Promise<string[]> {
	const text = await Bun.file(DOC).text();
	const start = text.indexOf("### 13.6 ");
	const end = text.indexOf("### 13.7 ");
	expect(start).toBeGreaterThan(-1);
	expect(end).toBeGreaterThan(start);
	const section = text.slice(start, end);
	const names = [...section.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? "");
	// 자리표시자(`<usecase>`)는 `<` 때문에 형식에 맞지 않아 빠진다.
	return names.filter((n) => POINT_NAME.test(n));
}

// §13.6 에 아직 적지 않은 지점 — 문서에 올리면 여기서 뺀다.
const NOT_YET_DOCUMENTED = ["events.outbox_writer.after_append"];

describe("FAULT_POINTS", () => {
	test("값 집합이 F16 §13.6 의 구체 지점 이름과 같다", async () => {
		const documented = new Set(await documentedPoints());
		// 하한만 본다 — 아직 안 적은 지점이 문서에 올라가도 깨지지 않는다. 누락·초과는 아래 집합 비교가 잡는다.
		expect(documented.size).toBeGreaterThanOrEqual(6);
		expect(new Set<string>(Object.values(FAULT_POINTS))).toEqual(
			new Set([...documented, ...NOT_YET_DOCUMENTED]),
		);
	});

	test("모든 값이 `<모듈>.<컴포넌트>.<지점>` 소문자 snake_case 다", () => {
		for (const name of Object.values(FAULT_POINTS)) {
			expect(name).toMatch(POINT_NAME);
		}
	});
});
