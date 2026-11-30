// 권한 명세(roles.json)의 해석 — unknown 입력을 검증된 명세로 바꾼다. 적용(GRANT/REVOKE)은 이 파일의 책임이 아니다.
// 검증 실패는 Err 이고 details.roles 에 어긋난 키(경로)를 싣는다. 역할 생성은 다루지 않고, 목록에서 뺀 역할의 기존 권한도 회수하지 않는다(TD-8 8-7).
import { PermanentError, Result } from "@pf/kernel";

// 객체 종류별 권한 화이트리스트 — 권한어가 SQL 에 그대로 들어가므로 여기 없는 값은 받지 않는다.
const PRIVILEGES = ["SELECT", "INSERT", "UPDATE", "DELETE"] as const;
const SEQUENCE_PRIVILEGES = ["USAGE", "SELECT", "UPDATE"] as const;
const FUNCTION_PRIVILEGES = ["EXECUTE"] as const;
export type Privilege = (typeof PRIVILEGES)[number];
export type SequencePrivilege = (typeof SEQUENCE_PRIVILEGES)[number];
export type FunctionPrivilege = (typeof FUNCTION_PRIVILEGES)[number];

export type RoleGrant<P extends string = Privilege> = {
	readonly role: string;
	readonly privileges: ReadonlyArray<P>;
};

export type TableGrants = {
	readonly schema: string;
	readonly table: string;
	readonly grants: ReadonlyArray<RoleGrant>;
};

export type SequenceGrants = {
	readonly schema: string;
	readonly sequence: string;
	readonly grants: ReadonlyArray<RoleGrant<SequencePrivilege>>;
};

// 함수는 인자 목록 없이 이름으로 가리킨다 — 스키마 안에서 이름이 겹치면 적용이 실패한다(Postgres 가 모호하다고 거절).
export type FunctionGrants = {
	readonly schema: string;
	readonly function: string;
	readonly grants: ReadonlyArray<RoleGrant<FunctionPrivilege>>;
};

export type RolesSpec = {
	readonly roles: ReadonlyArray<string>;
	readonly tables: ReadonlyArray<TableGrants>;
	// 선택 키라 명세에 없으면 빈 배열이다.
	readonly sequences: ReadonlyArray<SequenceGrants>;
	readonly functions: ReadonlyArray<FunctionGrants>;
};

// SQL 식별자로 그대로 인용되는 값이라 형식을 좁게 잡는다. 명세 문자열을 SQL 에 이어 붙이지 않는다.
const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIdentifier(value: unknown): value is string {
	return typeof value === "string" && IDENTIFIER.test(value);
}

function isOneOf<P extends string>(
	allowed: ReadonlyArray<P>,
	value: unknown,
): value is P {
	return allowed.some((item) => item === value);
}

function reject(key: string, message: string): Result<never, PermanentError> {
	return Result.err(
		new PermanentError({
			message: `roles 명세가 올바르지 않다: ${message}`,
			details: { roles: key },
		}),
	);
}

function parseRoleNames(
	value: unknown,
): Result<ReadonlyArray<string>, PermanentError> {
	if (!Array.isArray(value)) {
		return reject("roles", "roles 는 배열이어야 한다");
	}
	const names: string[] = [];
	for (const item of value) {
		// public 은 PUBLIC 의사 역할과 혼동되므로 관리 역할로 받지 않는다.
		if (!isIdentifier(item) || item === "public") {
			return reject(
				"roles",
				"roles 의 항목은 식별자여야 하고 public 일 수 없다",
			);
		}
		if (names.includes(item)) {
			return reject("roles", `roles 에 ${item} 가 중복이다`);
		}
		names.push(item);
	}
	return Result.ok(names);
}

function parsePrivileges<P extends string>(
	value: unknown,
	key: string,
	allowed: ReadonlyArray<P>,
): Result<ReadonlyArray<P>, PermanentError> {
	if (!Array.isArray(value) || value.length === 0) {
		return reject(key, "권한은 비지 않은 배열이어야 한다");
	}
	const privileges: P[] = [];
	for (const item of value) {
		if (!isOneOf(allowed, item)) {
			return reject(key, "허용되지 않은 권한이다");
		}
		if (privileges.includes(item)) {
			return reject(key, `권한 ${item} 가 중복이다`);
		}
		privileges.push(item);
	}
	return Result.ok(privileges);
}

// 표·시퀀스·함수가 같은 모양({ "<스키마>.<이름>": { 역할: 권한[] } })이라 구역(section)만 바꿔 한 파서로 읽는다.
function parseSection<P extends string, G>(
	section: string,
	noun: string,
	raw: unknown,
	roles: ReadonlyArray<string>,
	allowed: ReadonlyArray<P>,
	build: (schema: string, name: string, grants: RoleGrant<P>[]) => G,
): Result<G[], PermanentError> {
	if (!isRecord(raw)) {
		return reject(section, `${section} 는 객체여야 한다`);
	}
	const parsed: G[] = [];
	for (const [key, value] of Object.entries(raw)) {
		const parts = key.split(".");
		const [schema, name] = parts;
		if (parts.length !== 2 || !isIdentifier(schema) || !isIdentifier(name)) {
			return reject(
				`${section}.${key}`,
				`${noun} 키는 <스키마>.<${noun}> 두 식별자여야 한다`,
			);
		}
		if (!isRecord(value)) {
			return reject(
				`${section}.${key}`,
				`${noun}의 값은 { 역할: 권한[] } 객체여야 한다`,
			);
		}
		const grants: RoleGrant<P>[] = [];
		for (const [role, rawPrivileges] of Object.entries(value)) {
			const path = `${section}.${key}.${role}`;
			if (!roles.includes(role)) {
				return reject(path, "roles 에 없는 역할이다");
			}
			const privileges = parsePrivileges(rawPrivileges, path, allowed);
			if (!privileges.ok) {
				return privileges;
			}
			grants.push({ role, privileges: privileges.value });
		}
		parsed.push(build(schema, name, grants));
	}
	return Result.ok(parsed);
}

// sequences·functions 는 선택이다 — 쓰는 모듈이 생길 때 적는다.
const TOP_LEVEL_KEYS: ReadonlyArray<string> = [
	"roles",
	"tables",
	"sequences",
	"functions",
];

export function parseRolesSpec(
	input: unknown,
): Result<RolesSpec, PermanentError> {
	if (!isRecord(input)) {
		return reject("(root)", "최상위는 객체여야 한다");
	}
	for (const key of Object.keys(input)) {
		if (!TOP_LEVEL_KEYS.includes(key)) {
			return reject(key, "알 수 없는 최상위 키다");
		}
	}
	if (!("roles" in input)) {
		return reject("roles", "roles 키가 없다");
	}
	if (!("tables" in input)) {
		return reject("tables", "tables 키가 없다");
	}
	const roles = parseRoleNames(input.roles);
	if (!roles.ok) {
		return roles;
	}
	const tables = parseSection(
		"tables",
		"표",
		input.tables,
		roles.value,
		PRIVILEGES,
		(schema, table, grants) => ({ schema, table, grants }),
	);
	if (!tables.ok) {
		return tables;
	}
	const sequences = parseSection(
		"sequences",
		"시퀀스",
		"sequences" in input ? input.sequences : {},
		roles.value,
		SEQUENCE_PRIVILEGES,
		(schema, sequence, grants) => ({ schema, sequence, grants }),
	);
	if (!sequences.ok) {
		return sequences;
	}
	const functions = parseSection(
		"functions",
		"함수",
		"functions" in input ? input.functions : {},
		roles.value,
		FUNCTION_PRIVILEGES,
		(schema, name, grants) => ({ schema, function: name, grants }),
	);
	if (!functions.ok) {
		return functions;
	}
	return Result.ok({
		roles: roles.value,
		tables: tables.value,
		sequences: sequences.value,
		functions: functions.value,
	});
}
