// B3(CQRS) 판정 시험 — 메모리 입력만 쓴다. 파일·네트워크·시계를 읽지 않는다.
import { describe, expect, test } from "bun:test";
import {
	type CqrsInput,
	checkCqrs,
	collectAdapterTables,
} from "./check-cqrs.ts";

const WRITE_PORT = "modules/m/src/port/w.ts";
const READ_PORT = "modules/m/src/port/r.ts";
const COMMAND = "modules/m/src/usecase/command/c.ts";
const QUERY = "modules/m/src/usecase/query/q.ts";

const declaration = {
	ports: {
		"src/port/w.ts": { kind: "write", tables: ["m.entry"] },
		"src/port/r.ts": { kind: "read", tables: ["m_read.entry_view"] },
	},
};

function input(over: Partial<CqrsInput> = {}): CqrsInput {
	return {
		edges: [],
		files: new Set([WRITE_PORT, READ_PORT, COMMAND, QUERY]),
		declarations: new Map<string, unknown>([["m", declaration]]),
		exceptions: undefined,
		sources: new Map<string, string>(),
		...over,
	};
}

const labels = (i: CqrsInput) =>
	checkCqrs(i).map((v) => `${v.rule} ${v.from}${v.to ? ` → ${v.to}` : ""}`);

describe("usecase 방향", () => {
	test("command → 쓰기 포트, query → 읽기 포트는 통과한다", () => {
		expect(
			labels(
				input({
					edges: [
						{ from: COMMAND, to: WRITE_PORT },
						{ from: QUERY, to: READ_PORT },
					],
				}),
			),
		).toEqual([]);
	});

	test("command → 읽기 포트는 B3-command-read", () => {
		expect(
			labels(input({ edges: [{ from: COMMAND, to: READ_PORT }] })),
		).toEqual([`B3-command-read ${COMMAND} → ${READ_PORT}`]);
	});

	test("query → 쓰기 포트는 B3-query-write", () => {
		expect(labels(input({ edges: [{ from: QUERY, to: WRITE_PORT }] }))).toEqual(
			[`B3-query-write ${QUERY} → ${WRITE_PORT}`],
		);
	});

	test("선언 없는 포트는 B3-undeclared-port 다 — 선언 파일이 아예 없어도 같다", () => {
		const edge = { from: QUERY, to: "modules/m/src/port/other.ts" };
		expect(labels(input({ edges: [edge] }))).toEqual([
			`B3-undeclared-port ${edge.from} → ${edge.to}`,
		]);
		expect(labels(input({ edges: [edge], declarations: new Map() }))).toEqual([
			`B3-undeclared-port ${edge.from} → ${edge.to}`,
		]);
	});

	test("usecase/event 와 port 밖으로 가는 간선은 이 규칙의 대상이 아니다", () => {
		expect(
			labels(
				input({
					edges: [
						{ from: "modules/m/src/usecase/event/e.ts", to: WRITE_PORT },
						{ from: QUERY, to: "modules/m/src/domain/d.ts" },
					],
				}),
			),
		).toEqual([]);
	});

	test("같은 간선이 여러 번 와도 한 건이다", () => {
		const edge = { from: COMMAND, to: READ_PORT };
		expect(labels(input({ edges: [edge, edge] }))).toHaveLength(1);
	});
});

// identity 모듈의 모양 — 쓰기·읽기 포트와 표 없는 보조 포트(토큰 생성·해시)가 한 모듈에 함께 있다.
describe("kind none 과 usecase 방향 (S2-1 identity 형)", () => {
	const REPO = "modules/identity/src/port/session-repository.ts";
	const LOOKUP = "modules/identity/src/port/session-lookup.ts";
	const HASHER = "modules/identity/src/port/token-hasher.ts";
	const ISSUE =
		"modules/identity/src/usecase/command/issue-anonymous-session.ts";
	const RESOLVE = "modules/identity/src/usecase/query/resolve-session.ts";
	const identity = {
		ports: {
			"src/port/session-repository.ts": {
				kind: "write",
				tables: ["identity.session"],
			},
			"src/port/session-lookup.ts": {
				kind: "read",
				tables: ["identity.session", "identity.user_account"],
			},
			"src/port/token-hasher.ts": { kind: "none", tables: [] },
		},
	};
	const x4 = {
		exceptions: [
			{ id: "X4", reader: LOOKUP, schemaObject: "identity.session" },
			{ id: "X4", reader: LOOKUP, schemaObject: "identity.user_account" },
		],
	};
	const identityInput = (over: Partial<CqrsInput> = {}) =>
		input({
			files: new Set([REPO, LOOKUP, HASHER, ISSUE, RESOLVE]),
			declarations: new Map<string, unknown>([["identity", identity]]),
			exceptions: x4,
			...over,
		});

	test("none 포트는 command·query 양쪽에서 통과한다", () => {
		expect(
			labels(
				identityInput({
					edges: [
						{ from: ISSUE, to: HASHER },
						{ from: RESOLVE, to: HASHER },
					],
				}),
			),
		).toEqual([]);
	});

	test("none 포트가 있어도 write·read 방향 판정은 그대로다 — query → 쓰기 포트는 B3-query-write", () => {
		expect(
			labels(
				identityInput({
					edges: [
						{ from: ISSUE, to: REPO },
						{ from: RESOLVE, to: LOOKUP },
						{ from: RESOLVE, to: REPO },
					],
				}),
			),
		).toEqual([`B3-query-write ${RESOLVE} → ${REPO}`]);
	});

	test("none 선언이 없는 포트는 여전히 B3-undeclared-port 다 — none 은 선언한 포트에만 적용된다", () => {
		const edge = { from: ISSUE, to: "modules/identity/src/port/other.ts" };
		expect(labels(identityInput({ edges: [edge] }))).toEqual([
			`B3-undeclared-port ${edge.from} → ${edge.to}`,
		]);
	});

	test("none 으로 선언한 포트 파일이 없으면 위반이다 — none 도 파일 존재는 본다", () => {
		expect(
			labels(identityInput({ files: new Set([REPO, LOOKUP, ISSUE, RESOLVE]) })),
		).toEqual([`B3-declaration modules/identity/port-kinds.json → ${HASHER}`]);
	});
});

describe("예외 등록", () => {
	const exception = (reader: string, schemaObject: string) => ({
		exceptions: [{ id: "X1", reader, schemaObject }],
	});

	test("예외가 걸린 표를 모두 덮을 때만 방향 위반이 사라진다", () => {
		const edges = [{ from: COMMAND, to: READ_PORT }];
		expect(
			labels(
				input({ edges, exceptions: exception(COMMAND, "m_read.entry_view") }),
			),
		).toEqual([]);
		// 표가 다르면 덮이지 않는다.
		expect(
			labels(input({ edges, exceptions: exception(COMMAND, "m_read.other") })),
		).toHaveLength(1);
		// reader 가 다른 usecase 면 덮이지 않는다.
		expect(
			labels(
				input({
					edges,
					exceptions: exception(
						"modules/m/src/usecase/command/else.ts",
						"m_read.entry_view",
					),
				}),
			),
		).toHaveLength(1);
	});

	test("포트가 reader 인 예외는 그 포트를 쓰는 usecase 방향 위반도 덮는다", () => {
		expect(
			labels(
				input({
					edges: [{ from: COMMAND, to: READ_PORT }],
					exceptions: exception(READ_PORT, "m_read.entry_view"),
				}),
			),
		).toEqual([]);
	});

	test("예외를 무시하면 안 된다 — 읽기 포트가 쓰기 표를 선언하는 X3 형은 예외가 있어야 통과한다", () => {
		const x3 = {
			ports: {
				"src/port/r.ts": { kind: "read", tables: ["m.trace_step"] },
			},
		};
		const withoutException = input({
			declarations: new Map([["m", x3]]),
		});
		expect(labels(withoutException)).toEqual([
			"B3-declaration modules/m/port-kinds.json → modules/m/src/port/r.ts",
		]);
		expect(
			labels({
				...withoutException,
				exceptions: exception(READ_PORT, "m.trace_step"),
			}),
		).toEqual([]);
	});

	test("예외 파일의 형식이 틀리면 B3-declaration 이고 맞는 항목은 계속 쓰인다", () => {
		const result = labels(
			input({
				edges: [{ from: COMMAND, to: READ_PORT }],
				exceptions: {
					exceptions: [
						{ id: "X1", reader: COMMAND, schemaObject: "m_read.entry_view" },
						{ id: "X2" },
					],
				},
			}),
		);
		expect(result).toEqual(["B3-declaration modules/cqrs-exceptions.json"]);
		expect(labels(input({ exceptions: null }))).toEqual([
			"B3-declaration modules/cqrs-exceptions.json",
		]);
	});
});

describe("선언 정합 (B3-declaration)", () => {
	const decl = (ports: unknown) =>
		input({ declarations: new Map([["m", { ports }]]) });
	const reasons = (i: CqrsInput) => checkCqrs(i).map((v) => v.detail ?? "");

	test("kind 가 write·read·none 이 아니면 위반이다", () => {
		expect(
			reasons(decl({ "src/port/w.ts": { kind: "rw", tables: ["m.a"] } })),
		).toEqual(['kind 는 "write"·"read"·"none" 중 하나여야 한다']);
	});

	// none 포트 — DB 표를 건드리지 않는 포트(토큰·해시·외부 API 등). 선언한 포트 파일이 검사 결과에 있어야 한다.
	const NONE_PORT = "modules/m/src/port/n.ts";
	const withNone = (nonePort: unknown, over: Partial<CqrsInput> = {}) =>
		input({
			declarations: new Map([["m", { ports: { "src/port/n.ts": nonePort } }]]),
			files: new Set([NONE_PORT, COMMAND, QUERY]),
			...over,
		});

	test("none 포트는 tables 가 빈 배열이면 위반이 아니다", () => {
		expect(labels(withNone({ kind: "none", tables: [] }))).toEqual([]);
	});

	test("none 포트가 표를 선언하면 위반이다 — none 이 표를 숨기는 문이 되면 안 된다", () => {
		expect(reasons(withNone({ kind: "none", tables: ["m.entry"] }))).toEqual([
			"kind none 은 tables 가 빈 배열이어야 한다",
		]);
	});

	test("command 와 query 가 모두 none 포트를 임포트해도 위반이 아니다", () => {
		expect(
			labels(
				withNone(
					{ kind: "none", tables: [] },
					{
						edges: [
							{ from: COMMAND, to: NONE_PORT },
							{ from: QUERY, to: NONE_PORT },
						],
					},
				),
			),
		).toEqual([]);
	});

	test("tables 가 비었거나 문자열이 아니면 위반이다", () => {
		// 읽기 포트로 시험한다 — 쓰기 포트는 빈 tables 를 "쓰기 표 하나 이상" 위반이 대신 잡아 이 분기를 지워도 초록이 된다.
		expect(
			reasons(decl({ "src/port/r.ts": { kind: "read", tables: [] } })),
		).toEqual(["tables 는 비지 않은 문자열 배열이어야 한다"]);
		expect(
			reasons(decl({ "src/port/w.ts": { kind: "write", tables: [1] } })),
		).toHaveLength(1);
	});

	test("표의 스키마가 <m> 도 <m>_read 도 아니면 위반이다", () => {
		const r = reasons(
			decl({ "src/port/w.ts": { kind: "write", tables: ["m.a", "x.b"] } }),
		);
		expect(r).toHaveLength(1);
		expect(r[0]).toContain('"x.b"');
	});

	test("<스키마>.<표> 형식이 아니면 위반이다", () => {
		expect(
			reasons(decl({ "src/port/w.ts": { kind: "write", tables: ["m"] } }))
				.length,
		).toBeGreaterThan(0);
		// 점이 둘이면 parts[1] 이 비어 있지 않아 `!parts[1]` 로는 안 잡힌다 — parts.length 판정이 맡는다.
		expect(
			reasons(decl({ "src/port/w.ts": { kind: "write", tables: ["m.a.b"] } })),
		).toEqual(['표 "m.a.b" 는 <스키마>.<표> 형식이어야 한다']);
	});

	test("읽기 포트가 쓰기 스키마 표를 선언하면(예외 없음) 위반이다", () => {
		expect(
			reasons(decl({ "src/port/r.ts": { kind: "read", tables: ["m.entry"] } })),
		).toHaveLength(1);
	});

	test("쓰기 포트가 쓰기 스키마 표를 하나도 안 갖고 있으면 위반이다", () => {
		expect(
			reasons(
				decl({ "src/port/w.ts": { kind: "write", tables: ["m_read.v"] } }),
			),
		).toHaveLength(1);
	});

	test("선언한 포트 파일이 검사 결과에 없으면 위반이다", () => {
		const i = input({ files: new Set([COMMAND]) });
		expect(checkCqrs(i).map((v) => v.to)).toEqual([WRITE_PORT, READ_PORT]);
	});

	test("계약 패키지(-contract)에 선언을 두면 위반이다", () => {
		const i = input({ declarations: new Map([["m-contract", declaration]]) });
		expect(labels(i)).toEqual([
			"B3-declaration modules/m-contract/port-kinds.json",
		]);
	});

	test("파싱 실패(null)·최상위 형식 오류는 위반이고 그 모듈의 방향 판정은 건너뛴다", () => {
		for (const bad of [null, [], { ports: [] }, { nope: 1 }]) {
			const i = input({
				declarations: new Map<string, unknown>([["m", bad]]),
				edges: [{ from: COMMAND, to: READ_PORT }],
			});
			expect(labels(i)).toEqual(["B3-declaration modules/m/port-kinds.json"]);
		}
	});

	test("형식이 틀린 선언 하나가 다른 모듈의 판정을 막지 않는다", () => {
		const i = input({
			declarations: new Map<string, unknown>([
				["bad", null],
				["m", declaration],
			]),
			edges: [{ from: COMMAND, to: READ_PORT }],
		});
		expect(labels(i)).toEqual([
			"B3-declaration modules/bad/port-kinds.json",
			`B3-command-read ${COMMAND} → ${READ_PORT}`,
		]);
	});
});

describe("어댑터 표 대조 (B3-adapter-table)", () => {
	const DIR = "modules/m/src/adapter/postgres/";
	const SCHEMA = `${DIR}schema.ts`;
	const SCHEMA_TEXT = [
		'const m = pgSchema("m");',
		'const mRead = pgSchema("m_read");',
		'export const entry = m.table("entry", {});',
		'export const secret = m.table("secret", {});',
		'export const entryView = mRead.table("entry_view", {});',
	].join("\n");
	const WRITE_PORT_FILE = "modules/m/src/port/w.ts";
	const NONE_PORT_FILE = "modules/m/src/port/n.ts";
	const W = `${DIR}w.ts`;
	const writePort = (adapters?: unknown) => ({
		kind: "write",
		tables: ["m.entry"],
		...(adapters === undefined ? {} : { adapters }),
	});

	/** 포트 선언과 어댑터 소스로 입력을 만든다 — 선언한 파일은 전부 files 에 넣어 존재 위반을 피한다. */
	function adapterInput(
		ports: Record<string, unknown>,
		sources: Record<string, string>,
		over: Partial<CqrsInput> = {},
	): CqrsInput {
		const adapters = Object.values(ports).flatMap((decl) => {
			const list = (decl as { adapters?: unknown }).adapters;
			return Array.isArray(list) ? list.map((a) => `modules/m/${a}`) : [];
		});
		return input({
			files: new Set([
				...Object.keys(ports).map((p) => `modules/m/${p}`),
				...adapters,
				...Object.keys(sources),
			]),
			declarations: new Map<string, unknown>([["m", { ports }]]),
			sources: new Map(Object.entries({ [SCHEMA]: SCHEMA_TEXT, ...sources })),
			...over,
		});
	}
	const importOf = (names: string, from = "./schema.ts") =>
		`import { ${names} } from "${from}";\nexport const x = 1;\n`;

	test("none 포트의 adapters 에 적힌 어댑터가 표를 임포트하면 위반이다 (TD-10 10-6)", () => {
		const n = `${DIR}n.ts`;
		expect(
			labels(
				adapterInput(
					{
						"src/port/n.ts": {
							kind: "none",
							tables: [],
							adapters: ["src/adapter/postgres/n.ts"],
						},
					},
					{ [n]: importOf("entry") },
				),
			),
		).toEqual([`B3-adapter-table ${n} → ${NONE_PORT_FILE}`]);
	});

	test("쓰기 포트 어댑터가 선언한 표만 임포트하면 통과한다", () => {
		expect(
			labels(
				adapterInput(
					{ "src/port/w.ts": writePort(["src/adapter/postgres/w.ts"]) },
					{ [W]: importOf("entry") },
				),
			),
		).toEqual([]);
	});

	test("선언 밖 표를 임포트하면 위반이다", () => {
		expect(
			labels(
				adapterInput(
					{ "src/port/w.ts": writePort(["src/adapter/postgres/w.ts"]) },
					{ [W]: importOf("entry, secret") },
				),
			),
		).toEqual([`B3-adapter-table ${W} → ${SCHEMA}`]);
	});

	test("쓰기·읽기 두 포트에 적힌 어댑터는 선언 표의 합집합과 비교한다 (identity 형)", () => {
		const ports = {
			"src/port/w.ts": writePort(["src/adapter/postgres/w.ts"]),
			"src/port/r.ts": {
				kind: "read",
				tables: ["m_read.entry_view"],
				adapters: ["src/adapter/postgres/w.ts"],
			},
		};
		expect(
			labels(adapterInput(ports, { [W]: importOf("entry, entryView") })),
		).toEqual([]);
		expect(
			labels(adapterInput(ports, { [W]: importOf("entry, secret") })),
		).toEqual([`B3-adapter-table ${W} → ${SCHEMA}`]);
	});

	test("선언했지만 임포트하지 않은 표는 위반이 아니다", () => {
		expect(
			labels(
				adapterInput(
					{ "src/port/w.ts": writePort(["src/adapter/postgres/w.ts"]) },
					{ [W]: "export const x = 1;\n" },
				),
			),
		).toEqual([]);
	});

	test("별칭 임포트는 원래 이름으로, 네임스페이스 임포트는 그 스키마의 모든 표로 판정한다", () => {
		const ports = { "src/port/w.ts": writePort(["src/adapter/postgres/w.ts"]) };
		// 확장자 없는 지정자도 schema.ts 로 푼다.
		expect(
			labels(adapterInput(ports, { [W]: importOf("entry as e", "./schema") })),
		).toEqual([]);
		// 별칭 이름이 선언한 표와 같아도 원래 이름(secret)이 판정 대상이다.
		expect(
			labels(adapterInput(ports, { [W]: importOf("secret as entry") })),
		).toEqual([`B3-adapter-table ${W} → ${SCHEMA}`]);
		// 네임스페이스는 선언 밖 표(secret·entry_view) 둘을 각각 위반으로 센다.
		expect(
			labels(
				adapterInput(ports, {
					[W]: 'import * as s from "./schema.ts";\nexport const x = s;\n',
				}),
			),
		).toEqual([
			`B3-adapter-table ${W} → ${SCHEMA}`,
			`B3-adapter-table ${W} → ${SCHEMA}`,
		]);
	});

	test("어느 adapters 에도 없는 파일이 표를 임포트하면 위반이다 — 다른 디렉토리의 상대 지정자도 푼다", () => {
		const u = `${DIR}u.ts`;
		const o = "modules/m/src/adapter/other/o.ts";
		const cases = adapterInput(
			{ "src/port/w.ts": writePort(["src/adapter/postgres/w.ts"]) },
			{
				[W]: importOf("entry"),
				[u]: importOf("entry"),
				[o]: importOf("entry", "../postgres/schema.ts"),
			},
		);
		expect(labels(cases).sort()).toEqual([
			`B3-adapter-table ${o} → ${SCHEMA}`,
			`B3-adapter-table ${u} → ${SCHEMA}`,
		]);
		// 선언 밖 표 위반과 라벨이 같아 detail 로 구분한다.
		expect(
			checkCqrs(cases).every((v) => v.detail?.includes("adapters 에도 없는")),
		).toBe(true);
	});

	test("./schema.js 지정자도 .ts 와 같게 판정한다 — 선언 밖 표·미선언 어댑터가 위반이다", () => {
		const ports = { "src/port/w.ts": writePort(["src/adapter/postgres/w.ts"]) };
		const u = `${DIR}u.ts`;
		// bundler 해석은 ./schema.js 를 schema.ts 로 잇는다 — 이것을 못 읽으면 그 어댑터만 규칙에서 빠진다.
		expect(
			labels(adapterInput(ports, { [W]: importOf("entry", "./schema.js") })),
		).toEqual([]);
		expect(
			labels(adapterInput(ports, { [W]: importOf("secret", "./schema.js") })),
		).toEqual([`B3-adapter-table ${W} → ${SCHEMA}`]);
		expect(
			labels(adapterInput(ports, { [u]: importOf("entry", "./schema.js") })),
		).toEqual([`B3-adapter-table ${u} → ${SCHEMA}`]);
	});

	test("표를 임포트하지 않는 미선언 파일은 대상이 아니다", () => {
		expect(
			labels(
				adapterInput(
					{ "src/port/w.ts": writePort() },
					{
						[`${DIR}classification.ts`]: importOf("hash", "node:crypto"),
						[`${DIR}helper.ts`]: importOf("other", "./other.ts"),
					},
				),
			),
		).toEqual([]);
	});

	test("구문 분석에 실패한 어댑터·schema.ts, 해석 못한 .table export 는 위반이다 (fail-closed)", () => {
		const ports = { "src/port/w.ts": writePort(["src/adapter/postgres/w.ts"]) };
		expect(
			labels(adapterInput(ports, { [W]: "import { from from ;;" })),
		).toEqual([`B3-adapter-table ${W}`]);
		expect(
			labels(adapterInput(ports, { [W]: "x", [SCHEMA]: "export const = ;" })),
		).toEqual([`B3-adapter-table ${SCHEMA}`]);
		expect(
			labels(
				adapterInput(
					ports,
					{ [W]: importOf("entry") },
					{
						sources: new Map([
							[SCHEMA, 'export const entry = unknown.table("entry", {});'],
							[W, importOf("entry")],
						]),
					},
				),
			),
		).toEqual([`B3-adapter-table ${SCHEMA}`]);
	});

	test("선언 항목이 broken 인 모듈은 대조를 건너뛴다 — 형식 위반만 남는다", () => {
		const ports = {
			"src/port/w.ts": writePort(["src/adapter/postgres/w.ts"]),
			"src/port/bad.ts": { kind: "bogus", tables: [] },
		};
		expect(
			labels(adapterInput(ports, { [`${DIR}u.ts`]: importOf("secret") })),
		).toEqual([
			"B3-declaration modules/m/port-kinds.json → modules/m/src/port/bad.ts",
		]);
	});

	test("sources 가 비면 이 규칙의 위반은 0 이고 판정한 쌍도 0 이다", () => {
		const base = adapterInput(
			{ "src/port/w.ts": writePort(["src/adapter/postgres/w.ts"]) },
			{ [W]: importOf("entry") },
		);
		const empty = { ...base, sources: new Map<string, string>() };
		expect(collectAdapterTables(empty)).toEqual({
			adapterTables: 0,
			violations: [],
		});
	});

	test("adapters 형식 — 배열이 아님·src/adapter/ 밖·정규화 안 됨·중복·검사 결과에 없는 파일은 B3-declaration 이다", () => {
		const decl = "modules/m/port-kinds.json";
		const wrong = (adapters: unknown) =>
			labels(adapterInput({ "src/port/w.ts": writePort(adapters) }, {}));
		const portTo = `${decl} → ${WRITE_PORT_FILE}`;
		expect(wrong("src/adapter/postgres/w.ts")).toEqual([
			`B3-declaration ${portTo}`,
		]);
		expect(wrong([1])).toEqual([`B3-declaration ${portTo}`]);
		expect(wrong(["src/domain/x.ts"])).toEqual([`B3-declaration ${portTo}`]);
		expect(wrong(["src/adapter/../domain/x.ts"])).toEqual([
			`B3-declaration ${portTo}`,
		]);
		expect(
			wrong(["src/adapter/postgres/w.ts", "src/adapter/postgres/w.ts"]),
		).toEqual([`B3-declaration ${portTo}`]);
		// 형식은 맞지만 files 에 없는 파일.
		const gone = input({
			files: new Set([WRITE_PORT_FILE]),
			declarations: new Map<string, unknown>([
				[
					"m",
					{
						ports: {
							"src/port/w.ts": writePort(["src/adapter/postgres/w.ts"]),
						},
					},
				],
			]),
		});
		expect(labels(gone)).toEqual([`B3-declaration ${decl} → ${W}`]);
	});

	test("adapterTables 는 판정한 (어댑터, 표) 쌍의 수다 — 위반 여부와 무관하다", () => {
		const result = collectAdapterTables(
			adapterInput(
				{ "src/port/w.ts": writePort(["src/adapter/postgres/w.ts"]) },
				{ [W]: importOf("entry, secret") },
			),
		);
		expect(result.adapterTables).toBe(2);
		expect(result.violations).toHaveLength(1);
	});
});
