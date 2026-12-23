// 앞으로만 호환 검사(TD-17 17-2) — 이번 변경이 더한 마이그레이션이 "추가만" 하는지 본다(09-ci-cd.md §4, F16 §8.6).
// 정책: 배포를 되돌려도 직전 코드가 새 스키마에서 돌아야 한다. 그래서 새 표·새 인덱스·비워도 되는 새 컬럼만 그냥 통과시킨다.
// 판정(judgeAdditive)은 파일을 읽지 않는 순수 함수이고, git 에서 새 파일을 고르는 일은 runAdditiveCheck 가 한다.
//
// 대상: `merge-base(기준, HEAD)..HEAD` 에서 **추가된** `modules/<m>/migrations/*.sql` 뿐이다. 이미 기준에 있는 파일은 고칠 수 없으므로(MI-sql-modified) 다시 판정하지 않는다.
// 통과: CREATE SCHEMA · CREATE TABLE · 유일하지 않은 CREATE INDEX · COMMENT ON · 비워도 되거나 기본값이 있는 ADD COLUMN · 같은 파일에서 만든 표에 하는 모든 변경.
// 나머지는 위반이다. 의도한 변경이면 그 문장 바로 위 줄에 `-- compat: <직전 코드가 새 스키마에서도 도는 이유>` 를 적는다. 이유는 출력에 그대로 나온다.
//
// 한계:
//  - SQL 모양만 본다. 예외의 이유가 맞는지, 직전 코드가 정말 도는지는 사람이 본다(직전 코드로 돌리는 `migration n-1` 은 아직 없다).
//  - 새 표가 기존 표를 외래키로 참조하면 직전 코드의 삭제가 막힐 수 있는데 이것은 못 본다.
//  - 기본값은 `NULL`·`(NULL)`·`CAST(NULL AS …)` 만 없는 것으로 본다. `nullif('a','a')` 처럼 계산해야 NULL 인 식은 못 가린다.
//  - 잠금 시간은 보지 않는다(기존 표의 CREATE INDEX 는 쓰기를 막는다).
// 종료 코드: 0 위반 없음 · 1 위반 있음 또는 git 실패. 출력은 arch.ts 와 같은 `<규칙> <경로>:<줄> (<사유>)` 줄 + 요약 한 줄.
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { mustGit, parseNameStatus } from "./check-migration-immutable.ts";
import {
	IDENT,
	normalizeIdent,
	stripMigration,
} from "./check-migration-isolation.ts";

export type AdditiveFinding = {
	readonly rule: string;
	readonly path: string;
	readonly line: number;
	readonly detail: string;
	/** `-- compat:` 로 적은 이유. 있으면 위반이 아니라 예외다. */
	readonly reason: string | null;
};

export const ADDITIVE_RULE_IDS: readonly string[] = [
	"MA-statement",
	"MA-alter-existing",
	"MA-column",
];

const SQL_PATH = /^modules\/[^/]+\/migrations\/[^/]+\.sql$/;
const MIN_REASON_LENGTH = 10;
const COMPAT = /^[ \t]*--[ \t]*compat:[ \t]*(.*)$/gm;

const NAME = String.raw`(?:${IDENT})(?:\s*\.\s*(?:${IDENT}))*`;
const CREATE_TABLE = new RegExp(
	String.raw`^CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?(${NAME})`,
	"iu",
);
const CREATE_INDEX = new RegExp(
	String.raw`^CREATE\s+(UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:(?:${IDENT})\s+)?ON\s+(?:ONLY\s+)?(${NAME})`,
	"iu",
);
const ALTER_TABLE = new RegExp(
	String.raw`^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(${NAME})`,
	"iu",
);
// COLUMN 을 꼭 요구한다 — 생략을 받으면 `ADD CONSTRAINT x` 가 컬럼 추가로 읽힌다.
const ADD_COLUMN = new RegExp(
	String.raw`^ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:${IDENT})\s+(.+)$`,
	"isu",
);
const HARMLESS = /^(?:CREATE\s+SCHEMA|COMMENT\s+ON)\b/i;
const ATTACHES = /\b(?:PARTITION\s+OF|INHERITS)\b/i;
// 새 표에 하는 변경이어도 상대 표가 바뀐다.
const JOINS_EXISTING = /\bATTACH\s+PARTITION\b|(?<!\bNO\s+)\bINHERIT\b/i;
const COLUMN_CONSTRAINT =
	/\b(?:UNIQUE|CHECK|REFERENCES|PRIMARY|GENERATED|CONSTRAINT)\b/i;
const NOT_NULL = /\bNOT\s+NULL\b/i;
// `DEFAULT (NULL)`·`DEFAULT CAST(NULL AS …)` 도 기본값이 없는 것이다.
const HAS_DEFAULT = /\bDEFAULT\b(?![\s(]*(?:CAST[\s(]+)?NULL\b)/i;

/** 큰따옴표 식별자의 속을 같은 길이로 가린다 — 이름 속의 `;`·`,`·예약어가 문법으로 읽히지 않게 한다. */
function maskQuoted(sql: string): string {
	return sql.replace(
		/"(?:[^"]|"")+"/g,
		(quoted) => `"${"q".repeat(quoted.length - 2)}"`,
	);
}

/** 괄호 밖의 쉼표로 가른다. */
function splitTopLevel(text: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < text.length; i += 1) {
		const char = text.charAt(i);
		if (char === "(") {
			depth += 1;
		} else if (char === ")") {
			depth -= 1;
		} else if (char === "," && depth === 0) {
			parts.push(text.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(text.slice(start));
	return parts.map((part) => part.trim());
}

type Statement = {
	/** 주석·문자열·따옴표 속을 가린 문장. */
	readonly masked: string;
	/** 같은 길이의, 식별자가 살아 있는 문장. */
	readonly text: string;
	readonly line: number;
	readonly reason: string | null;
};

// 문장 위의 주석에서 이유를 읽는다. 앞 문장과 같은 줄의 꼬리 주석은 앞 문장의 것이라 세지 않는다.
function readReason(lead: string, isFirst: boolean): string | null {
	const newline = lead.indexOf("\n");
	const own = isFirst ? lead : newline === -1 ? "" : lead.slice(newline + 1);
	const reasons = [...own.matchAll(COMPAT)].map((match) =>
		(match[1] ?? "").trim(),
	);
	return reasons.length === 0 ? null : reasons.join(" ");
}

function splitStatements(sql: string): Statement[] {
	const stripped = stripMigration(sql, { blankDollarBodies: true });
	const masked = maskQuoted(stripped);
	const statements: Statement[] = [];
	let start = 0;
	while (start < masked.length) {
		const semicolon = masked.indexOf(";", start);
		const end = semicolon === -1 ? masked.length : semicolon;
		const body = masked.slice(start, end);
		const trimmed = body.trim();
		if (trimmed !== "") {
			const from = start + body.indexOf(trimmed);
			statements.push({
				masked: trimmed,
				text: stripped.slice(from, from + trimmed.length),
				line: stripped.slice(0, from).split("\n").length,
				reason: readReason(sql.slice(start, from), start === 0),
			});
		}
		start = end + 1;
	}
	return statements;
}

/** 정규식이 이름으로 끝나게 만들어져 있어 이름의 자리는 일치 문자열의 끝이다. */
function nameAt(statement: Statement, match: RegExpExecArray): string {
	const length = match.at(-1)?.length ?? 0;
	const raw = statement.text.slice(match[0].length - length, match[0].length);
	return [...raw.matchAll(new RegExp(IDENT, "gu"))]
		.map((part) => normalizeIdent(part[0]))
		.join(".");
}

type Problem = { readonly rule: string; readonly detail: string };

function judgeColumn(definition: string): Problem | null {
	if (COLUMN_CONSTRAINT.test(definition)) {
		return {
			rule: "MA-column",
			detail: "새 컬럼에 제약이나 생성 규칙이 붙어 있다",
		};
	}
	return NOT_NULL.test(definition) && !HAS_DEFAULT.test(definition)
		? {
				rule: "MA-column",
				detail: "기본값 없는 NOT NULL 컬럼이라 직전 코드의 INSERT 가 실패한다",
			}
		: null;
}

function judgeAlter(table: string, actions: string): Problem | null {
	for (const action of splitTopLevel(actions)) {
		const column = ADD_COLUMN.exec(action);
		if (column === null) {
			return {
				rule: "MA-alter-existing",
				detail: `기존 표 ${table} 에 컬럼 추가가 아닌 변경을 한다`,
			};
		}
		const problem = judgeColumn(column[1] ?? "");
		if (problem !== null) {
			return problem;
		}
	}
	return null;
}

function judgeStatement(
	statement: Statement,
	created: Set<string>,
): Problem | null {
	const { masked } = statement;
	if (HARMLESS.test(masked)) {
		return null;
	}
	const table = CREATE_TABLE.exec(masked);
	if (table !== null && !ATTACHES.test(masked)) {
		// IF NOT EXISTS 는 이미 있던 표일 수 있어 "이 파일이 만든 표" 로 세지 않는다.
		if (table[1] === undefined) {
			created.add(nameAt(statement, table));
		}
		return null;
	}
	const index = CREATE_INDEX.exec(masked);
	if (index !== null) {
		const target = nameAt(statement, index);
		return index[1] === undefined || created.has(target)
			? null
			: {
					rule: "MA-alter-existing",
					detail: `기존 표 ${target} 에 유일 인덱스를 더한다`,
				};
	}
	const alter = ALTER_TABLE.exec(masked);
	if (alter !== null) {
		const target = nameAt(statement, alter);
		if (JOINS_EXISTING.test(masked)) {
			return {
				rule: "MA-alter-existing",
				detail: `${target} 에 다른 표를 파티션·상속으로 잇는다`,
			};
		}
		return created.has(target)
			? null
			: judgeAlter(target, masked.slice(alter[0].length));
	}
	return {
		rule: "MA-statement",
		detail: `추가로 보지 않는 문장이다 — ${masked.split(/\s+/).slice(0, 3).join(" ")}`,
	};
}

/** 새 마이그레이션 파일마다 "추가만" 을 어긴 문장을 낸다. 이유를 적은 문장은 `reason` 이 채워진다. */
export function judgeAdditive(
	files: ReadonlyArray<{ readonly path: string; readonly sql: string }>,
): AdditiveFinding[] {
	const findings: AdditiveFinding[] = [];
	for (const { path, sql } of files) {
		const created = new Set<string>();
		for (const statement of splitStatements(sql)) {
			const problem = judgeStatement(statement, created);
			if (problem === null) {
				continue;
			}
			const { line, reason } = statement;
			const accepted = reason !== null && reason.length >= MIN_REASON_LENGTH;
			findings.push({
				rule: problem.rule,
				path,
				line,
				detail:
					reason !== null && !accepted
						? `${problem.detail} · compat 이유가 ${MIN_REASON_LENGTH}자보다 짧다`
						: problem.detail,
				reason: accepted ? reason : null,
			});
		}
	}
	return findings;
}

export function formatFinding(finding: AdditiveFinding): string {
	const { rule, path, line, detail, reason } = finding;
	return reason === null
		? `${rule} ${path}:${line} (${detail})`
		: `예외 ${rule} ${path}:${line} (${detail}) — ${reason}`;
}

export function runAdditiveCheck(
	repoRoot: string,
	base: string,
): {
	readonly findings: ReadonlyArray<AdditiveFinding>;
	readonly mergeBase: string;
	readonly files: number;
} {
	const mergeBase = mustGit(repoRoot, ["merge-base", base, "HEAD"]).trim();
	const diff = mustGit(repoRoot, [
		"diff",
		"--name-status",
		"--no-renames",
		"-z",
		mergeBase,
		"HEAD",
		"--",
		"modules",
	]);
	const files = parseNameStatus(diff)
		.filter(({ status, path }) => status === "A" && SQL_PATH.test(path))
		.map(({ path }) => ({
			path,
			sql: mustGit(repoRoot, ["show", `HEAD:${path}`]),
		}));
	return { findings: judgeAdditive(files), mergeBase, files: files.length };
}

if (import.meta.main) {
	const { values } = parseArgs({
		args: Bun.argv.slice(2),
		options: { base: { type: "string", default: "main" } },
		strict: true,
	});
	// 예외는 잡지 않는다 — git 실패는 고장이고 Bun 이 종료 1 로 끝낸다.
	const report = runAdditiveCheck(
		fileURLToPath(new URL("../", import.meta.url)),
		values.base,
	);
	for (const finding of report.findings) {
		console.log(formatFinding(finding));
	}
	const violations = report.findings.filter((f) => f.reason === null).length;
	console.log(
		`check:migration-additive: 기준 ${values.base}(${report.mergeBase.slice(0, 7)}) · 새 파일 ${report.files} · 예외 ${report.findings.length - violations} · 위반 ${violations}`,
	);
	process.exitCode = violations === 0 ? 0 : 1;
}
