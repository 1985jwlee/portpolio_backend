// B3(CQRS) 판정 — 그래프 간선과 선언을 받아 위반을 돌려주는 순수 함수다(파일을 읽지 않는다).
// 포트의 종류(쓰기/읽기)는 파일명이 아니라 그 포트가 건드리는 스키마 표로 정하고(표를 건드리지 않는 포트는 none),
// 그 선언을 modules/<m>/port-kinds.json 에 둔다(docs/design/01-repository-structure.md §5 B3).
// 선언의 형식·정합과 usecase 방향을 보고, 어댑터가 schema.ts 에서 임포트한 표를 그 어댑터를 `adapters` 에 적은
// 포트들의 선언 표와 대조한다(B3-adapter-table). 어댑터 소스 텍스트는 arch.ts 가 읽어 넘기고 이 파일은 파싱만 한다.
// 한계: 판정 단위는 파일이고, 표는 schema.ts 직접 임포트만 본다(전이·재수출·원시 SQL·동적 임포트·implements 는 보지 않는다).
// 표 지도는 schema.ts 의 "export const x = <pgSchema 변수>.table("…")" 직접 호출만 읽는다 — export { x }·as 단언으로 감싼 표는 지도에 없어 그 표의 임포트를 보지 못한다.
// 선언했지만 임포트하지 않은 표나 연산 방향(읽기/쓰기)은 보지 않는다. 실행은 `bun run arch` 로만 한다(scripts/arch.ts).
import { posix } from "node:path/posix";
import type { Module } from "@swc/core";
import { parseSync } from "@swc/core";
import type { ArchViolation } from "./arch.ts";

export type CqrsInput = {
	/** dependency-cruiser 가 해석한 로컬 간선(검사 루트 기준 상대 경로). */
	readonly edges: ReadonlyArray<{ readonly from: string; readonly to: string }>;
	/** 실제로 본 로컬 소스 — 선언한 포트 파일이 여기 있어야 한다. */
	readonly files: ReadonlySet<string>;
	/**
	 * 키는 모듈 디렉토리명, 값은 그 modules/<m>/port-kinds.json 을 파싱한 값(검증 전).
	 * 파일이 없으면 키가 없고, 파싱에 실패했으면 값이 null 이다.
	 */
	readonly declarations: ReadonlyMap<string, unknown>;
	/** modules/cqrs-exceptions.json 파싱 값. 파일이 없으면 undefined, 파싱 실패면 null. */
	readonly exceptions: unknown;
	/**
	 * `modules/<m>/src/adapter/` 아래 소스 텍스트 — 키는 검사 루트 기준 상대 경로(슬래시).
	 * 어댑터가 임포트한 표를 선언과 대조하는 데 쓴다.
	 */
	readonly sources: ReadonlyMap<string, string>;
};

/** 이 파일이 낼 수 있는 위반 ID — 시험 기대 표와의 대응을 확인하는 데 쓴다. */
export const CQRS_RULE_IDS: readonly string[] = [
	"B3-declaration",
	"B3-undeclared-port",
	"B3-command-read",
	"B3-query-write",
	"B3-adapter-table",
];

const EXCEPTIONS_PATH = "modules/cqrs-exceptions.json";
const USECASE_PATH = /^modules\/([^/]+)\/src\/usecase\/(command|query)\//;

type Kind = "write" | "read" | "none";
type PortDecl = {
	readonly kind: Kind;
	readonly tables: readonly string[];
	/** 이 포트를 구현하는 어댑터 — 모듈 디렉토리 기준 경로(`src/adapter/…`). 선언이 없으면 빈 배열. */
	readonly adapters: readonly string[];
};
type PortEntry = PortDecl | "broken";
type Exception = { readonly reader: string; readonly schemaObject: string };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function declViolation(
	from: string,
	detail: string,
	to?: string,
): ArchViolation {
	return to === undefined
		? { rule: "B3-declaration", from, detail }
		: { rule: "B3-declaration", from, to, detail };
}

/** 예외 목록을 읽는다. 형식이 틀린 항목은 위반으로 올리고 건너뛴다. */
function parseExceptions(raw: unknown): {
	exceptions: Exception[];
	violations: ArchViolation[];
} {
	if (raw === undefined) {
		return { exceptions: [], violations: [] };
	}
	if (!isRecord(raw) || !Array.isArray(raw.exceptions)) {
		return {
			exceptions: [],
			violations: [
				declViolation(
					EXCEPTIONS_PATH,
					"최상위 객체의 exceptions 배열이 필요하다",
				),
			],
		};
	}
	const exceptions: Exception[] = [];
	const violations: ArchViolation[] = [];
	raw.exceptions.forEach((entry: unknown, index) => {
		if (
			isRecord(entry) &&
			typeof entry.id === "string" &&
			typeof entry.reader === "string" &&
			typeof entry.schemaObject === "string"
		) {
			exceptions.push({
				reader: entry.reader,
				schemaObject: entry.schemaObject,
			});
			return;
		}
		violations.push(
			declViolation(
				EXCEPTIONS_PATH,
				`exceptions[${index}] 는 { id, reader, schemaObject } 문자열 셋이어야 한다`,
			),
		);
	});
	return { exceptions, violations };
}

function isCovered(
	exceptions: readonly Exception[],
	readers: readonly string[],
	table: string,
): boolean {
	return exceptions.some(
		(e) => e.schemaObject === table && readers.includes(e.reader),
	);
}

const ADAPTER_PREFIX = "src/adapter/";

/** 선택 필드 `adapters` 를 읽는다 — 없으면 빈 배열, 형식이 틀리면 사유를 돌려준다. */
function parseAdapters(raw: unknown): readonly string[] | string {
	if (raw === undefined) {
		return [];
	}
	if (
		!Array.isArray(raw) ||
		!raw.every((a): a is string => typeof a === "string")
	) {
		return "adapters 는 문자열 배열이어야 한다";
	}
	// 정규화한 값과 다르면(`..`·`.`·`//`) 어떤 파일과도 맞지 않아 조용히 통과하므로 선언 단계에서 막는다.
	if (
		!raw.every((a) => a.startsWith(ADAPTER_PREFIX) && posix.normalize(a) === a)
	) {
		return `adapters 의 경로는 정규화된 ${ADAPTER_PREFIX}… 경로여야 한다`;
	}
	return new Set(raw).size === raw.length
		? raw
		: "adapters 에 같은 경로가 두 번 적혀 있다";
}

/** 포트 선언 하나를 구조만 읽는다. 구조가 틀리면 사유를 돌려준다. */
function parsePortDecl(raw: unknown): PortDecl | string {
	if (!isRecord(raw)) {
		return "포트 선언은 { kind, tables } 객체여야 한다";
	}
	const { kind, tables } = raw;
	if (kind !== "write" && kind !== "read" && kind !== "none") {
		return 'kind 는 "write"·"read"·"none" 중 하나여야 한다';
	}
	const adapters = parseAdapters(raw.adapters);
	if (typeof adapters === "string") {
		return adapters;
	}
	if (kind === "none") {
		// none 은 DB 표를 건드리지 않는 포트다 — 표를 적을 수 있으면 읽기·쓰기 검사를 피하는 문이 된다.
		return Array.isArray(tables) && tables.length === 0
			? { kind, tables: [], adapters }
			: "kind none 은 tables 가 빈 배열이어야 한다";
	}
	if (
		!Array.isArray(tables) ||
		tables.length === 0 ||
		!tables.every((t): t is string => typeof t === "string")
	) {
		return "tables 는 비지 않은 문자열 배열이어야 한다";
	}
	return { kind, tables, adapters };
}

/** 포트 선언의 의미 정합 — 표의 스키마와 kind 가 맞는가. */
function checkPortSemantics(
	module: string,
	declPath: string,
	portFile: string,
	decl: PortDecl,
	exceptions: readonly Exception[],
): ArchViolation[] {
	if (decl.kind === "none") {
		return [];
	}
	const violations: ArchViolation[] = [];
	const writeSchema = module;
	const readSchema = `${module}_read`;
	for (const table of decl.tables) {
		const parts = table.split(".");
		const schema = parts[0];
		if (parts.length !== 2 || !parts[0] || !parts[1]) {
			violations.push(
				declViolation(
					declPath,
					`표 "${table}" 는 <스키마>.<표> 형식이어야 한다`,
					portFile,
				),
			);
		} else if (schema !== writeSchema && schema !== readSchema) {
			violations.push(
				declViolation(
					declPath,
					`표 "${table}" 의 스키마는 ${writeSchema} 또는 ${readSchema} 여야 한다`,
					portFile,
				),
			);
		}
	}
	if (decl.kind === "read") {
		for (const table of decl.tables) {
			const isWriteTable = table.split(".")[0] === writeSchema;
			if (isWriteTable && !isCovered(exceptions, [portFile], table)) {
				violations.push(
					declViolation(
						declPath,
						`읽기 포트가 쓰기 스키마 표 "${table}" 를 선언했다(예외 등록 없음)`,
						portFile,
					),
				);
			}
		}
	} else if (!decl.tables.some((t) => t.split(".")[0] === writeSchema)) {
		violations.push(
			declViolation(
				declPath,
				`쓰기 포트는 ${writeSchema} 스키마 표를 하나 이상 선언해야 한다`,
				portFile,
			),
		);
	}
	return violations;
}

/** 모듈 하나의 port-kinds.json 을 검증하고 포트 선언 표를 돌려준다. */
function parseModuleDeclaration(
	module: string,
	raw: unknown,
	files: ReadonlySet<string>,
	exceptions: readonly Exception[],
): { ports: Map<string, PortEntry> | "broken"; violations: ArchViolation[] } {
	const declPath = `modules/${module}/port-kinds.json`;
	if (module.endsWith("-contract")) {
		return {
			ports: "broken",
			violations: [
				declViolation(
					declPath,
					"계약 패키지(-contract)에는 포트 선언을 두지 않는다",
				),
			],
		};
	}
	if (!isRecord(raw) || !isRecord(raw.ports)) {
		return {
			ports: "broken",
			violations: [
				declViolation(
					declPath,
					"파싱할 수 없거나 최상위 객체의 ports 객체가 없다",
				),
			],
		};
	}
	const ports = new Map<string, PortEntry>();
	const violations: ArchViolation[] = [];
	for (const [relativePath, rawDecl] of Object.entries(raw.ports)) {
		const portFile = `modules/${module}/${relativePath}`;
		const parsed = parsePortDecl(rawDecl);
		if (typeof parsed === "string") {
			violations.push(declViolation(declPath, parsed, portFile));
			ports.set(portFile, "broken");
			continue;
		}
		ports.set(portFile, parsed);
		violations.push(
			...checkPortSemantics(module, declPath, portFile, parsed, exceptions),
		);
		if (!files.has(portFile)) {
			violations.push(
				declViolation(
					declPath,
					"선언한 포트 파일이 검사 결과에 없다",
					portFile,
				),
			);
		}
		for (const adapter of parsed.adapters) {
			const adapterFile = `modules/${module}/${adapter}`;
			if (!files.has(adapterFile)) {
				violations.push(
					declViolation(
						declPath,
						"선언한 어댑터 파일이 검사 결과에 없다",
						adapterFile,
					),
				);
			}
		}
	}
	return { ports, violations };
}

/** usecase 하나가 포트 하나를 쓰는 간선의 방향을 판정한다. */
function checkDirection(
	usecase: string,
	direction: "command" | "query",
	portFile: string,
	decl: PortDecl,
	exceptions: readonly Exception[],
): ArchViolation | undefined {
	const forbiddenKind: Kind = direction === "command" ? "read" : "write";
	if (decl.kind !== forbiddenKind) {
		return undefined;
	}
	// 걸린 표를 모두 예외가 덮어야 통과한다(usecase 또는 포트가 reader 로 등재).
	const allCovered = decl.tables.every((table) =>
		isCovered(exceptions, [usecase, portFile], table),
	);
	if (allCovered) {
		return undefined;
	}
	return {
		rule: direction === "command" ? "B3-command-read" : "B3-query-write",
		from: usecase,
		to: portFile,
	};
}

type ModuleTable = Map<string, PortEntry> | "broken";

/** 모든 모듈의 선언을 읽는다 — 선언·예외 형식 위반과 모듈별 포트 표를 함께 돌려준다. */
function loadModules(input: CqrsInput): {
	exceptions: Exception[];
	modules: Map<string, ModuleTable>;
	violations: ArchViolation[];
} {
	const { exceptions, violations } = parseExceptions(input.exceptions);
	const modules = new Map<string, ModuleTable>();
	for (const [module, raw] of input.declarations) {
		const parsed = parseModuleDeclaration(module, raw, input.files, exceptions);
		modules.set(module, parsed.ports);
		violations.push(...parsed.violations);
	}
	return { exceptions, modules, violations };
}

/** swc 구문 분석 — 실패하면 사유 한 줄을 돌려준다(조용히 건너뛰지 않으려고 호출자가 위반으로 올린다). */
function parseSource(text: string): Module | string {
	try {
		return parseSync(text, { syntax: "typescript" });
	} catch (cause) {
		const message = cause instanceof Error ? cause.message : String(cause);
		return message.split("\n")[0] ?? message;
	}
}

type SchemaTables = {
	/** 내보낸 이름 → `<스키마>.<표>`. */
	readonly byExport: ReadonlyMap<string, string>;
	/** `.table(` 로 만들었는데 해석하지 못한 최상위 export 이름. */
	readonly unresolved: readonly string[];
};

/** schema.ts 의 최상위 `pgSchema("…")` 변수와 `<변수>.table("…", …)` export 를 읽는다. 함수 본문은 걷지 않는다. */
function readSchemaTables(program: Module): SchemaTables {
	const schemaVars = new Map<string, string>();
	const byExport = new Map<string, string>();
	const unresolved: string[] = [];
	for (const item of program.body) {
		const isExport = item.type === "ExportDeclaration";
		const declaration = isExport ? item.declaration : item;
		if (declaration.type !== "VariableDeclaration") {
			continue;
		}
		for (const declarator of declaration.declarations) {
			const { id, init } = declarator;
			if (id.type !== "Identifier" || init?.type !== "CallExpression") {
				continue;
			}
			const { callee } = init;
			const first = init.arguments[0]?.expression;
			const literal = first?.type === "StringLiteral" ? first.value : undefined;
			if (callee.type === "Identifier" && callee.value === "pgSchema") {
				if (literal !== undefined) {
					schemaVars.set(id.value, literal);
				}
				continue;
			}
			const isTableCall =
				callee.type === "MemberExpression" &&
				callee.property.type === "Identifier" &&
				callee.property.value === "table";
			if (!isTableCall || !isExport) {
				continue;
			}
			const owner =
				callee.object.type === "Identifier"
					? schemaVars.get(callee.object.value)
					: undefined;
			if (owner === undefined || literal === undefined) {
				unresolved.push(id.value);
			} else {
				byExport.set(id.value, `${owner}.${literal}`);
			}
		}
	}
	return { byExport, unresolved };
}

/** 상대 지정자를 .ts 경로로 푼다 — 확장자 없음과 `.js`(bundler 해석이 .ts 로 잇는다)를 모두 .ts 로 본다. */
function resolveRelativeTs(file: string, specifier: string): string {
	const joined = posix.join(posix.dirname(file), specifier);
	switch (posix.extname(joined)) {
		case "":
			return `${joined}.ts`;
		case ".js":
			return `${joined.slice(0, -".js".length)}.ts`;
		default:
			return joined;
	}
}

/** 어댑터 파일이 schema.ts 에서 임포트한 표(`<스키마>.<표>`)를 모은다. 상대 지정자만 해석한다. */
function importedTables(
	file: string,
	program: Module,
	schemaPath: string,
	schema: SchemaTables,
): Set<string> {
	const found = new Set<string>();
	for (const item of program.body) {
		if (item.type !== "ImportDeclaration") {
			continue;
		}
		const specifier = item.source.value;
		if (!specifier.startsWith(".")) {
			continue;
		}
		const resolved = resolveRelativeTs(file, specifier);
		if (resolved !== schemaPath) {
			continue;
		}
		for (const imported of item.specifiers) {
			if (imported.type === "ImportNamespaceSpecifier") {
				for (const table of schema.byExport.values()) {
					found.add(table);
				}
			} else if (imported.type === "ImportSpecifier") {
				// 별칭 없이 가져오면 imported 가 비고 local 이 원래 이름이다.
				const table = schema.byExport.get(
					(imported.imported ?? imported.local).value,
				);
				if (table !== undefined) {
					found.add(table);
				}
			}
		}
	}
	return found;
}

/** 어댑터 파일 → 그 어댑터를 `adapters` 에 적은 포트들(포트 파일 경로·선언)의 역지도. */
function adaptersToPorts(
	module: string,
	ports: ReadonlyMap<string, PortEntry>,
): Map<string, Array<{ portFile: string; decl: PortDecl }>> {
	const reverse = new Map<
		string,
		Array<{ portFile: string; decl: PortDecl }>
	>();
	for (const [portFile, entry] of ports) {
		if (entry === "broken") {
			continue;
		}
		for (const adapter of entry.adapters) {
			const adapterFile = `modules/${module}/${adapter}`;
			const owners = reverse.get(adapterFile) ?? [];
			owners.push({ portFile, decl: entry });
			reverse.set(adapterFile, owners);
		}
	}
	return reverse;
}

/**
 * 어댑터가 schema.ts 에서 임포트한 표를, 그 어댑터를 `adapters` 에 적은 포트들의 `tables` 합집합과 대조한다.
 * `adapterTables` 는 판정한 (어댑터, 임포트한 표) 쌍의 수다 — 비공허성 가드가 0 이 아님을 보는 데 쓴다.
 */
export function collectAdapterTables(input: CqrsInput): {
	readonly adapterTables: number;
	readonly violations: readonly ArchViolation[];
} {
	const { modules } = loadModules(input);
	const violations: ArchViolation[] = [];
	let adapterTables = 0;
	for (const [module, ports] of modules) {
		// 선언이 이미 위반으로 올라간 모듈은 같은 원인을 두 번 내지 않으려고 건너뛴다.
		if (ports === "broken" || [...ports.values()].includes("broken")) {
			continue;
		}
		const schemaPath = `modules/${module}/src/adapter/postgres/schema.ts`;
		const schemaText = input.sources.get(schemaPath);
		let schema: SchemaTables = { byExport: new Map(), unresolved: [] };
		if (schemaText !== undefined) {
			const program = parseSource(schemaText);
			if (typeof program === "string") {
				violations.push(
					adapterViolation(schemaPath, `구문 분석 실패 — ${program}`),
				);
			} else {
				schema = readSchemaTables(program);
				for (const name of schema.unresolved) {
					violations.push(
						adapterViolation(
							schemaPath,
							`표 선언을 해석하지 못했다 — ${name} (pgSchema("…") 변수의 .table("…", …) 형태여야 한다)`,
						),
					);
				}
			}
		}
		const reverse = adaptersToPorts(module, ports);
		const prefix = `modules/${module}/src/adapter/`;
		const adapterFiles = [...input.sources.keys()]
			.filter((path) => path.startsWith(prefix) && path !== schemaPath)
			.sort();
		for (const file of adapterFiles) {
			const program = parseSource(input.sources.get(file) ?? "");
			if (typeof program === "string") {
				violations.push(adapterViolation(file, `구문 분석 실패 — ${program}`));
				continue;
			}
			const tables = [
				...importedTables(file, program, schemaPath, schema),
			].sort();
			adapterTables += tables.length;
			violations.push(
				...judgeAdapter(file, schemaPath, tables, reverse.get(file) ?? []),
			);
		}
	}
	return { adapterTables, violations };
}

function adapterViolation(
	from: string,
	detail: string,
	to?: string,
): ArchViolation {
	return to === undefined
		? { rule: "B3-adapter-table", from, detail }
		: { rule: "B3-adapter-table", from, to, detail };
}

/** 어댑터 하나가 임포트한 표를 그 어댑터를 적은 포트들의 선언과 대조한다. */
function judgeAdapter(
	file: string,
	schemaPath: string,
	tables: readonly string[],
	owners: ReadonlyArray<{ portFile: string; decl: PortDecl }>,
): ArchViolation[] {
	if (tables.length === 0) {
		return [];
	}
	const list = tables.join(", ");
	if (owners.length === 0) {
		return [
			adapterViolation(
				file,
				`어느 포트의 adapters 에도 없는 파일이 표 ${list} 를 임포트한다`,
				schemaPath,
			),
		];
	}
	const noneOwners = owners.filter(({ decl }) => decl.kind === "none");
	if (noneOwners.length > 0) {
		return noneOwners.map(({ portFile }) =>
			adapterViolation(
				file,
				`kind none 포트의 어댑터가 표 ${list} 를 임포트한다`,
				portFile,
			),
		);
	}
	const allowed = new Set(owners.flatMap(({ decl }) => decl.tables));
	const ownerNames = owners.map(({ portFile }) => portFile).join(", ");
	return tables
		.filter((table) => !allowed.has(table))
		.map((table) =>
			adapterViolation(
				file,
				`표 ${table} 는 포트(${ownerNames}) 선언에 없다`,
				schemaPath,
			),
		);
}

export function checkCqrs(input: CqrsInput): ArchViolation[] {
	const { exceptions, modules, violations } = loadModules(input);

	const seen = new Set<string>();
	for (const { from, to } of input.edges) {
		const match = USECASE_PATH.exec(from);
		const module = match?.[1];
		const direction = match?.[2];
		if (
			module === undefined ||
			(direction !== "command" && direction !== "query") ||
			!to.startsWith(`modules/${module}/src/port/`)
		) {
			continue;
		}
		const key = `${from}\0${to}`;
		if (seen.has(key)) {
			continue;
		}
		seen.add(key);

		const ports = modules.get(module);
		if (ports === "broken") {
			// 선언 파일 자체가 이미 위반으로 올라갔다 — 같은 원인을 한 번 더 내지 않는다.
			continue;
		}
		const entry = ports?.get(to);
		if (entry === "broken") {
			continue;
		}
		if (entry === undefined) {
			violations.push({ rule: "B3-undeclared-port", from, to });
			continue;
		}
		const violation = checkDirection(from, direction, to, entry, exceptions);
		if (violation !== undefined) {
			violations.push(violation);
		}
	}
	violations.push(...collectAdapterTables(input).violations);
	return violations;
}
