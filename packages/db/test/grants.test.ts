// 권한 문장 생성(L2) — DB 없이 grantStatements 가 내는 문장을 문자열로 본다. 적용 결과는 integration/grants.test.ts 가 본다.
// 회수 대상 스키마 = 접속 역할 소유 스키마 ∪ 명세 스키마(M-1): 명세에서 표가 전부 빠진 스키마도 회수 문장을 받아야 한다.
import { describe, expect, test } from "bun:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { grantStatements } from "../src/adapter/postgres/raw/grants.ts";
import type { RolesSpec } from "../src/roles-spec.ts";

const dialect = new PgDialect();

function render(
	spec: RolesSpec,
	ownedSchemas: ReadonlyArray<string>,
): string[] {
	return grantStatements(spec, ownedSchemas).map(
		(statement) => dialect.sqlToQuery(statement).sql,
	);
}

const noTables: RolesSpec = {
	roles: ["pf_api_rw"],
	tables: [],
	sequences: [],
	functions: [],
};

// 전역 기본 권한 문장 — 언제나 첫 문장이다. 스키마 지정이 없어야 효과가 있다(grants.ts 주석).
const DEFAULT_PRIVILEGES =
	"alter default privileges revoke execute on functions from PUBLIC";

describe("grantStatements — 회수 대상 스키마", () => {
	test("명세에 객체가 없어도 소유 스키마마다 회수 네 문장(스키마·표·시퀀스·루틴)이 나간다", () => {
		expect(render(noTables, ["alpha"])).toEqual([
			DEFAULT_PRIVILEGES,
			'revoke all on schema "alpha" from PUBLIC, "pf_api_rw"',
			'revoke all on all tables in schema "alpha" from PUBLIC, "pf_api_rw"',
			'revoke all on all sequences in schema "alpha" from PUBLIC, "pf_api_rw"',
			'revoke all on all routines in schema "alpha" from PUBLIC, "pf_api_rw"',
		]);
	});

	test("소유 스키마가 없고 객체도 없으면 전역 기본 권한 한 문장뿐이다", () => {
		expect(render(noTables, [])).toEqual([DEFAULT_PRIVILEGES]);
	});

	test("소유 스키마와 명세 스키마의 합집합을 이름순으로 낸다 — 겹치면 한 번만", () => {
		const spec: RolesSpec = {
			...noTables,
			tables: [
				{
					schema: "beta",
					table: "thing",
					grants: [{ role: "pf_api_rw", privileges: ["SELECT"] }],
				},
			],
		};
		const statements = render(spec, ["zeta", "beta", "alpha"]);
		const schemaOrder = statements
			.filter((text) => text.startsWith("revoke all on schema"))
			.map((text) => text.split(" ")[4]);
		expect(schemaOrder).toEqual(['"alpha"', '"beta"', '"zeta"']);
		// 명세 스키마에만 USAGE·부여가 나간다 — 소유만 한 스키마는 회수뿐이다.
		expect(statements.filter((text) => text.startsWith("grant "))).toEqual([
			'grant usage on schema "beta" to "pf_api_rw"',
			'grant SELECT on table "beta"."thing" to "pf_api_rw"',
		]);
	});

	test("소유 스키마 이름도 식별자로 인용된다 — 따옴표는 이스케이프된다", () => {
		const [, first] = render(noTables, ['a"b']);
		expect(first).toBe('revoke all on schema "a""b" from PUBLIC, "pf_api_rw"');
	});
});

describe("grantStatements — 전역 기본 권한", () => {
	test("첫 문장이고 스키마 지정이 없다 — `in schema` 형태는 PUBLIC EXECUTE 를 회수하지 못한다", () => {
		const statements = render(noTables, ["alpha", "beta"]);
		expect(statements[0]).toBe(DEFAULT_PRIVILEGES);
		expect(
			statements.filter((text) => text.includes("default privileges")),
		).toHaveLength(1);
		expect(statements[0]).not.toContain("in schema");
	});
});

describe("grantStatements — 시퀀스·함수", () => {
	const withObjects: RolesSpec = {
		roles: ["pf_api_rw", "pf_worker_rw"],
		tables: [],
		sequences: [
			{
				schema: "gamma",
				sequence: "ticket_seq",
				grants: [{ role: "pf_api_rw", privileges: ["USAGE", "SELECT"] }],
			},
		],
		functions: [
			{
				schema: "gamma",
				function: "touch",
				grants: [{ role: "pf_worker_rw", privileges: ["EXECUTE"] }],
			},
		],
	};

	test("시퀀스·함수만 있는 스키마도 대상 스키마가 되고 부여받은 역할에 USAGE 가 나간다", () => {
		const statements = render(withObjects, []);
		expect(statements).toEqual([
			DEFAULT_PRIVILEGES,
			'revoke all on schema "gamma" from PUBLIC, "pf_api_rw", "pf_worker_rw"',
			'revoke all on all tables in schema "gamma" from PUBLIC, "pf_api_rw", "pf_worker_rw"',
			'revoke all on all sequences in schema "gamma" from PUBLIC, "pf_api_rw", "pf_worker_rw"',
			'revoke all on all routines in schema "gamma" from PUBLIC, "pf_api_rw", "pf_worker_rw"',
			'grant usage on schema "gamma" to "pf_api_rw"',
			'grant usage on schema "gamma" to "pf_worker_rw"',
			'grant USAGE, SELECT on sequence "gamma"."ticket_seq" to "pf_api_rw"',
			'grant EXECUTE on function "gamma"."touch" to "pf_worker_rw"',
		]);
	});

	test("함수 부여 문장에 인자 목록이 없다", () => {
		const grant = render(withObjects, []).find((text) =>
			text.includes("on function"),
		);
		expect(grant).toBeDefined();
		expect(grant).not.toContain("(");
	});

	test("회수 문장이 같은 스키마의 부여 문장보다 먼저 나온다 — 명세에서 뺀 권한이 사라지는 계약", () => {
		const statements = render(withObjects, []);
		const lastRevoke = statements.findLastIndex((text) =>
			text.startsWith("revoke"),
		);
		const firstGrant = statements.findIndex((text) => text.startsWith("grant"));
		expect(lastRevoke).toBeLessThan(firstGrant);
	});
});
