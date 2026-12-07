// `@pf/db/columns` 진입점 가드(리뷰 4·5차) — 모듈 `schema.ts` 는 drizzle-kit(`db:generate`)이 Node 런타임으로 읽을 수 있어야 한다.
// `@pf/db` 인덱스는 `bun-sql` 드라이버(`bun` 모듈)를 끌어와 Node 에서 열리지 않으므로(실측: drizzle-kit 이 `Cannot find module 'bun'` 으로 실패),
// 스키마는 가벼운 `./columns` 진입점과 drizzle-orm 만 임포트한다. 모듈 스키마는 디렉토리 관례로 찾아 새 모듈이 자동으로 들어온다.
// 한계: 정적 검사라 허용 목록 밖의 런타임 임포트만 본다. 지정자가 변수인 `import(x)` 는 값을 알 수 없어 보지 못한다(리터럴 문자열 지정자만 본다). 상대 경로 `import type` 은 지워지므로 허용되고, 값 임포트인 상대 경로는 막는다(스키마가 다른 파일을 끌어오면 실패).
// Node 로 직접 여는 시험은 두지 않았다 — `node` 가 PATH 에 있고 타입 스트리핑을 지원해야 해서 환경에 따라 거짓 빨강이 된다. 실측은 tech-debt 10-12 행에 있다.
import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => Bun.file(`${root}${path}`).text();

const transpiler = new Bun.Transpiler({ loader: "ts" });

/**
 * 런타임에 남는 모듈 지정자 — Bun 의 파서(`scanImports`)가 읽는다. 정규식과 달리 템플릿 리터럴 동적 import·문자열 속 `/*`·재수출을 바르게 읽고,
 * 타입 전용 import 는 컴파일에서 지워지므로 제외한다(Node 가 읽을 때 만나지 않는다).
 */
function importSpecifiers(source: string): string[] {
	return transpiler.scanImports(source).map((entry) => entry.path);
}

/**
 * 내장 `jsonb` 를 쓰는가 — 변환 결과(주석이 지워진 JS)에서 `jsonb(…)` 호출과 `jsonb as 별칭` 임포트를 본다.
 * drizzle 내장 `jsonb` 는 Bun.SQL 과 이중 직렬화돼 객체 대신 JSON 문자열이 저장된다(DV-034). 이 가드가 없으면 허용 목록(`drizzle-orm/pg-core*`)이
 * 그 임포트를 허용하므로 L3 시험만이 잡는다. 한계: 문자열 리터럴 속 `"jsonb(x)"` 는 거짓 양성이다(스키마 모듈에는 없다). **우발적 사용만 막는다** — 의도적 우회(`jsonb` 를 변수에 담아 호출, `pg["jsonb"](…)`, `const { jsonb: j } = pg`, `jsonb?.(…)`, `export { jsonb } from …`, 내장이 아닌 `customType` 의 `dataType: () => "jsonb"`)는 잡지 못한다 — 그 경우는 L3 시험(`request-key-jsonb.test.ts` 의 `jsonb_typeof`)이 잡는다.
 */
function usesBuiltinJsonb(source: string): boolean {
	const code = transpiler.transformSync(source);
	return /\bjsonb\s*\(/.test(code) || /\bjsonb\s+as\b/.test(code);
}

async function moduleSchemas(): Promise<string[]> {
	const found: string[] = [];
	for await (const path of new Bun.Glob(
		"modules/*/src/adapter/postgres/schema.ts",
	).scan({ cwd: root })) {
		found.push(path);
	}
	return found.sort();
}

const ALLOWED = (specifier: string) =>
	specifier === "@pf/db/columns" ||
	specifier === "drizzle-orm" ||
	specifier.startsWith("drizzle-orm/pg-core");

describe("importSpecifiers (가드의 판정기)", () => {
	test("여러 줄·부수 효과·동적(템플릿 포함)·require·재수출을 잡고 주석·타입 전용은 무시한다", () => {
		const source = [
			"import {",
			"\ta,",
			"\tb,",
			'} from "multi";',
			'import type { T } from "typed";',
			'import "side-effect";',
			'const x = await import("dynamic");',
			"const t = await import(`template`);",
			'const y = require("cjs");',
			'export { r } from "reexport";',
			'export * from "star";',
			'// import { c } from "line-comment";',
			'/* import { d } from "block-comment"; */',
		].join("\n");
		expect(importSpecifiers(source).sort()).toEqual(
			[
				"cjs",
				"dynamic",
				"multi",
				"reexport",
				"side-effect",
				"star",
				"template",
			].sort(),
		);
	});

	test("문자열 속 /* 가 뒤의 import 를 가리지 않는다", () => {
		const source =
			'const s = "/*"; import { a } from "after-string"; const e = "*/";';
		expect(importSpecifiers(source)).toEqual(["after-string"]);
	});
});

describe("usesBuiltinJsonb (가드의 판정기)", () => {
	const imp = 'import { jsonb, pgSchema } from "drizzle-orm/pg-core";\n';
	test("호출·별칭 임포트·네임스페이스 호출을 잡는다", () => {
		expect(
			usesBuiltinJsonb(
				`${imp}export const x = pgSchema("a").table("t", { c: jsonb("c") });`,
			),
		).toBe(true);
		expect(usesBuiltinJsonb(`${imp}export const a = jsonb("a").array();`)).toBe(
			true,
		);
		expect(
			usesBuiltinJsonb(
				'import { jsonb as j } from "drizzle-orm/pg-core";\nexport const v = j("v");',
			),
		).toBe(true);
		expect(
			usesBuiltinJsonb(
				'import * as pg from "drizzle-orm/pg-core";\nexport const u = pg.jsonb("u");',
			),
		).toBe(true);
	});

	test("주석 속 언급과 jsonbObject 는 통과시킨다", () => {
		expect(
			usesBuiltinJsonb(
				'// 내장 jsonb("c") 는 쓰지 않는다\n/* jsonb("d") */\nimport { text } from "drizzle-orm/pg-core";\nexport const y = text("y");',
			),
		).toBe(false);
		expect(
			usesBuiltinJsonb(
				'import { jsonbObject } from "@pf/db/columns";\nexport const w = jsonbObject("w");',
			),
		).toBe(false);
	});
});

describe("@pf/db/columns 진입점", () => {
	test("columns.ts 는 drizzle-orm/pg-core 만 임포트한다", async () => {
		const specifiers = importSpecifiers(
			await read("packages/db/src/columns.ts"),
		);
		expect(specifiers.length).toBeGreaterThan(0);
		expect(specifiers.every((s) => s === "drizzle-orm/pg-core")).toBe(true);
	});

	test("package.json 이 ./columns 를 내보내고 인덱스는 jsonbObject 를 내보내지 않는다", async () => {
		const pkg = JSON.parse(await read("packages/db/package.json"));
		expect(pkg.exports["./columns"]).toBe("./src/columns.ts");
		// 소스 문자열이 아니라 실제 내보내는 이름으로 본다 — 주석에 이름이 적혀도 빨개지지 않는다.
		const index = await import("../src/index.ts");
		expect(Object.keys(index)).not.toContain("jsonbObject");
	});

	test("모듈 스키마를 찾았다 — 발견이 비면 아래 검사가 공허하게 통과한다", async () => {
		expect((await moduleSchemas()).length).toBeGreaterThanOrEqual(2);
	});

	test("모든 모듈 스키마가 내장 jsonb 를 쓰지 않는다 — 열은 jsonbObject 로 (DV-034)", async () => {
		for (const schema of await moduleSchemas()) {
			if (usesBuiltinJsonb(await read(schema))) {
				throw new Error(
					`${schema} 가 drizzle 내장 jsonb 를 쓴다 — 객체 대신 JSON 문자열이 저장된다(DV-034). "@pf/db/columns" 의 jsonbObject 를 쓴다.`,
				);
			}
		}
	});

	test("모든 모듈 스키마가 허용 목록(@pf/db/columns·drizzle-orm) 밖을 임포트하지 않는다", async () => {
		for (const schema of await moduleSchemas()) {
			const specifiers = importSpecifiers(await read(schema));
			const outside = specifiers.filter((s) => !ALLOWED(s));
			if (outside.length > 0) {
				throw new Error(
					`${schema} 가 허용 목록 밖을 임포트한다: ${outside.join(", ")}. 모듈 스키마는 drizzle-kit(Node)이 읽으므로 "@pf/db/columns"·"drizzle-orm"·"drizzle-orm/pg-core*" 만 쓴다 — "@pf/db" 인덱스는 bun 전용 드라이버를 끌어와 Node 에서 열리지 않는다. 열 형식이 더 필요하면 packages/db/src/columns.ts 에 더한다.`,
				);
			}
		}
	});
});
