import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
	checkRoles,
	loadModules,
	loadTableKeys,
	ROLES_RULE_IDS,
} from "./check-roles.ts";

const FIXTURES = fileURLToPath(new URL("./fixtures/roles/", import.meta.url));
const PASSING = `${FIXTURES}passing`;
const VIOLATING = `${FIXTURES}violating`;
const EMPTY = `${FIXTURES}empty`;
const BROKEN = `${FIXTURES}broken`;
const REPO = fileURLToPath(new URL("../", import.meta.url));

async function violationsOf(root: string) {
	return checkRoles(await loadModules(root), await loadTableKeys(root));
}

describe("판정(checkRoles)", () => {
	const modules = [{ module: "m", tables: ["s.a", "s.b"] }];

	test("모든 표가 등재돼 있으면 위반이 없다", () => {
		expect(checkRoles(modules, new Set(["s.a", "s.b", "s.c"]))).toEqual([]);
	});

	test("등재되지 않은 표마다 위반 하나이고 위치가 `<스키마>.<표>` 다", () => {
		const violations = checkRoles(modules, new Set(["s.a"]));
		expect(violations.map((v) => [v.rule, v.module, v.table])).toEqual([
			["ROLES-unlisted-table", "m", "s.b"],
		]);
	});

	test("스키마가 다른 같은 이름의 표는 등재로 치지 않는다", () => {
		const violations = checkRoles(modules, new Set(["other.a", "other.b"]));
		expect(violations).toHaveLength(2);
	});

	test("명세를 읽지 못했으면 위반 하나다 — 표마다 쏟지 않는다", () => {
		const violations = checkRoles(modules, undefined);
		expect(violations.map((v) => v.rule)).toEqual(["ROLES-invalid-spec"]);
	});

	test("대상 모듈이 없으면 명세를 읽지 못했어도 위반이 아니다", () => {
		expect(checkRoles([], undefined)).toEqual([]);
	});

	test("규칙 ID 목록이 판정이 내는 값을 덮는다", () => {
		const emitted = [
			...checkRoles(modules, new Set()),
			...checkRoles(modules, undefined),
		].map((v) => v.rule);
		for (const rule of emitted) {
			expect(ROLES_RULE_IDS).toContain(rule);
		}
	});
});

describe("픽스처 루트", () => {
	test("통과 루트: 스키마를 지정한 표와 public 표가 모두 등재돼 있다", async () => {
		const modules = await loadModules(PASSING);
		expect(modules).toEqual([
			{ module: "alpha", tables: ["alpha.item", "public.plain"] },
		]);
		expect(await violationsOf(PASSING)).toEqual([]);
	});

	test("위반 루트: 빠진 표가 `<스키마>.<표>` 로 보고된다", async () => {
		const violations = await violationsOf(VIOLATING);
		expect(violations.map((v) => `${v.rule} ${v.table}`).sort()).toEqual([
			"ROLES-unlisted-table alpha.extra",
			"ROLES-unlisted-table public.plain",
		]);
	});

	test("schema.ts 가 없는 모듈만 있는 루트는 대상이 0 이다", async () => {
		expect(await loadModules(EMPTY)).toEqual([]);
		expect(await violationsOf(EMPTY)).toEqual([]);
	});

	test("roles.json 모양이 틀린 루트는 위반 하나다", async () => {
		expect(await loadTableKeys(BROKEN)).toBeUndefined();
		const violations = await violationsOf(BROKEN);
		expect(violations.map((v) => v.rule)).toEqual(["ROLES-invalid-spec"]);
	});
});

describe("실행부", () => {
	async function run(root: string): Promise<{ code: number; out: string }> {
		const proc = Bun.spawn([process.execPath, "scripts/check-roles.ts", root], {
			cwd: REPO,
			stdout: "pipe",
			stderr: "pipe",
		});
		const out = await new Response(proc.stdout).text();
		return { code: await proc.exited, out };
	}

	test("위반이 있으면 종료 1 과 규칙 ID 를 출력한다", async () => {
		const { code, out } = await run(VIOLATING);
		expect(code).toBe(1);
		expect(out).toContain("ROLES-unlisted-table alpha alpha.extra");
	});

	test("통과하면 종료 0 이다", async () => {
		expect((await run(PASSING)).code).toBe(0);
	});

	test("대상이 0개여도 그 사실을 출력하고 종료 0 이다", async () => {
		const { code, out } = await run(EMPTY);
		expect(code).toBe(0);
		expect(out).toContain("검사 대상 0");
	});

	test("저장소 실상태: 모듈의 모든 Drizzle 표가 roles.json 에 등재돼 있다", async () => {
		const { code, out } = await run(REPO);
		expect(code).toBe(0);
		expect(out).toMatch(/모듈 \d+ · 위반 0/);
	});
});
