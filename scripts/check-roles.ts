// 권한 명세 등재 검사 — 모듈의 Drizzle 스키마(schema.ts)가 내보내는 모든 표가 packages/db/roles.json 의 `tables` 에 있는지 대조한다.
// 판정(checkRoles)은 파일을 읽지 않는 순수 함수이고, 파일을 읽어 판정 입력으로 바꾸는 일은 loadModules·loadTableKeys 가 한다
// (check-classification.ts 와 같은 모양). 정본: docs/domains/tech-debt.md TD-8 8-4, docs/design/10-security.md §5.1.
//
// 한계: 한 방향만 본다 — "Drizzle 표인데 roles.json 에 없다" 만 실패시킨다. 반대 방향("명세에 있는데 Drizzle 표가 없다")은 보지 않는다.
// roles.json 의 키 이름만 읽는다 — 권한 값의 검증은 db:migrate 의 파서(parseRolesSpec)가 한다.
// 시퀀스·함수는 Drizzle 표가 아니라 이 검사 대상이 아니다. DB 카탈로그와의 대조도 하지 않는다(정적 대조뿐).
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

export const ROLES_RULE_IDS: readonly string[] = [
	"ROLES-unlisted-table",
	"ROLES-invalid-spec",
];

export type RolesViolation = {
	readonly rule: string;
	readonly module?: string;
	/** `<스키마>.<표>` — roles.json 의 `tables` 키와 같은 모양이다. */
	readonly table?: string;
	readonly detail?: string;
};

export type ModuleTables = {
	readonly module: string;
	/** schema.ts 가 내보낸 Drizzle 표의 `<스키마>.<표>` 목록. */
	readonly tables: ReadonlyArray<string>;
};

/**
 * 모듈 표가 명세에 있는지 판정한다. `tableKeys` 가 undefined 면 roles.json 을 읽지 못한 것이다.
 * 대상 모듈이 없으면 명세를 읽지 못했어도 위반이 아니다 — 아직 대조할 것이 없다.
 */
export function checkRoles(
	modules: ReadonlyArray<ModuleTables>,
	tableKeys: ReadonlySet<string> | undefined,
): RolesViolation[] {
	if (modules.length === 0) {
		return [];
	}
	if (tableKeys === undefined) {
		return [
			{
				rule: "ROLES-invalid-spec",
				detail:
					"packages/db/roles.json 이 없거나 `tables` 객체를 가진 JSON 객체가 아니다",
			},
		];
	}
	const violations: RolesViolation[] = [];
	for (const { module, tables } of modules) {
		for (const table of tables) {
			if (!tableKeys.has(table)) {
				violations.push({
					rule: "ROLES-unlisted-table",
					module,
					table,
					detail: "roles.json 의 tables 에 없다 — 명세에 없으면 권한이 0 이다",
				});
			}
		}
	}
	return violations;
}

const SCHEMA_FILE = "src/adapter/postgres/schema.ts";

/** schema.ts 가 내보낸 Drizzle 표를 `<스키마>.<표>` 로 바꾼다. 스키마를 지정하지 않은 표는 `public` 이다. */
function tableKeysOf(schemaExports: Record<string, unknown>): string[] {
	const keys: string[] = [];
	for (const value of Object.values(schemaExports)) {
		if (is(value, PgTable)) {
			const config = getTableConfig(value);
			keys.push(`${config.schema ?? "public"}.${config.name}`);
		}
	}
	return keys.sort();
}

/**
 * `<root>/modules/<m>/src/adapter/postgres/schema.ts` 를 가진 모듈만 읽는다.
 * 경로를 계산해 동적으로 임포트하므로 정적 간선이 생기지 않는다(B4·B6 와 무관).
 */
export async function loadModules(root: string): Promise<ModuleTables[]> {
	const modulesDir = `${root}/modules`;
	if (!existsSync(modulesDir)) {
		return [];
	}
	const names = readdirSync(modulesDir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort();
	const modules: ModuleTables[] = [];
	for (const module of names) {
		const schemaPath = `${modulesDir}/${module}/${SCHEMA_FILE}`;
		if (!(await Bun.file(schemaPath).exists())) {
			continue;
		}
		const exported = (await import(pathToFileURL(schemaPath).href)) as Record<
			string,
			unknown
		>;
		modules.push({ module, tables: tableKeysOf(exported) });
	}
	return modules;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `<root>/packages/db/roles.json` 의 `tables` 키 집합. 파일이 없거나 JSON 이 아니거나 모양이 틀리면 undefined. */
export async function loadTableKeys(
	root: string,
): Promise<ReadonlySet<string> | undefined> {
	const file = Bun.file(`${root}/packages/db/roles.json`);
	if (!(await file.exists())) {
		return undefined;
	}
	let parsed: unknown;
	try {
		parsed = await file.json();
	} catch {
		// JSON 문법 오류 — 읽지 못한 것으로 보고 위반 하나로 올린다(다른 원인과 구분하지 않는다).
		return undefined;
	}
	if (!isRecord(parsed) || !isRecord(parsed.tables)) {
		return undefined;
	}
	return new Set(Object.keys(parsed.tables));
}

export function formatViolation(v: RolesViolation): string {
	const where = [v.module, v.table]
		.filter((part) => part !== undefined)
		.join(" ");
	const head = where === "" ? v.rule : `${v.rule} ${where}`;
	return v.detail === undefined ? head : `${head} (${v.detail})`;
}

if (import.meta.main) {
	const root =
		process.argv[2] ?? fileURLToPath(new URL("../", import.meta.url));
	const base = root.replace(/[\\/]$/, "");
	const modules = await loadModules(base);
	const violations = checkRoles(modules, await loadTableKeys(base));
	for (const violation of violations) {
		console.log(formatViolation(violation));
	}
	if (modules.length === 0) {
		console.log("check:roles: 검사 대상 0 (schema.ts 를 가진 모듈 없음)");
	} else {
		console.log(
			`check:roles: 모듈 ${modules.length} · 위반 ${violations.length}`,
		);
	}
	process.exitCode = violations.length === 0 ? 0 : 1;
}
