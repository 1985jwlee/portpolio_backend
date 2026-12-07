// 실측: 모듈 `schema.ts` 를 Node 런타임의 drizzle-kit 이 읽는가. 재실행: 저장소 루트에서 `bun install`, 그다음 `cd spikes/drizzle-kit-node-load && bun install && bun run.ts`
// 환경변수 NODE_BINS(`node:path` 의 delimiter 로 구분 — POSIX `:`, Windows `;`)로 Node 실행 파일을 여러 개 줄 수 있다 — 기본은 PATH 의 `node`.
// 대상 셋: ① events·identity 의 실제 `schema.ts` — SQL 을 생성하고, 생성 SQL 의 jsonb 열 집합이 커밋된 마이그레이션의 jsonb 열 집합과 같다(표·열·형식까지, 한쪽에만 있는 열은 어긋남).
//        ② 음성 대조 — `@pf/db` 인덱스를 임포트하는 스키마는 `Cannot find module 'bun'` 으로 실패한다.
//        ③ 추출기 자체 점검 — jsonb 열 변형(숫자·대문자 이름·NOT NULL·배열)을 이 파일의 추출기가 빠짐없이 뽑는다. 그에 앞서 시작할 때 문자열 입력 64케이스로 추출기·비교 함수를 점검한다(selfCheck).
// 증거(기본 results/, RESULTS_DIR 로 변경 가능): run-<시각>/ 에 대상마다 원문 stdout·stderr 와 생성된 SQL 을 그대로 두고, results/run-<시각>.txt 에 판정 요약을 둔다. 저장소의 마이그레이션은 읽기만 한다.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const repo = fileURLToPath(new URL("../../", import.meta.url));
const kit = join(here, "node_modules/drizzle-kit/bin.cjs");
const nodes = (process.env.NODE_BINS ?? "node").split(delimiter).filter(Boolean);

/** 추출기 자체 점검의 기대값 — control/schema-jsonb-variants.ts 가 만드는 열(표.열 형식, 배열은 `[]` 를 단다). */
const EXPECTED_VARIANTS = ["probe.variants.arr jsonb[]", "probe.variants.not_null jsonb", "probe.variants.payload_v2 jsonb", "probe.variants.plain jsonb", "probe.variants.responseBody jsonb"];

// ── 추출기 ────────────────────────────────────────────────────────────────────────────────────
// 마이그레이션 SQL 에서 jsonb 열을 뽑는다. 세 단계다.
//  ① maskSql — 주석(`--`·`/* */`)과 문자열 리터럴(`'…'`·`E'…'`·`$$…$$`)의 내용을 **같은 길이의 공백으로 가린다**(따옴표 식별자 `"…"` 는 그대로).
//     이후 모든 해석은 가린 SQL 한 벌에서 한다 — 주석 속 `'`·`);`·`CREATE TABLE` 이 해석을 흔들지 못한다.
//  ② 문장을 **나타난 순서대로** 처리한다: `CREATE [UNLOGGED|TEMP] TABLE [IF NOT EXISTS]`, `ALTER TABLE [IF EXISTS] [ONLY] … ADD COLUMN [IF NOT EXISTS] / DROP COLUMN /
//     RENAME COLUMN / RENAME TO / ALTER COLUMN … [SET DATA] TYPE`, `DROP TABLE`. 그래서 여러 마이그레이션을 이어 붙인 텍스트의 **최종 상태**가 나온다.
//     (대소문자 무관, 타입은 소문자로 정규화, `jsonb` 와 `jsonb[]` 는 구분. 한 ALTER 문장 안의 여러 action 은 DROP→RENAME→ADD→TYPE 순서로 처리한다.)
//  ③ **교차 점검** — 마스킹되지 않은 SQL 의 `jsonb` 낱말 수(`::jsonb` 캐스트 제외)가 ②가 열로 해석한 수보다 많으면 `unrecognized` 로 올린다. 마스킹 밖에서 열로 해석되지 않은 `jsonb`
//     낱말(`pg_catalog.jsonb`·`"jsonb"`·`jsonb[3]`·`CAST(x AS jsonb)`·스키마 없는 표 이름 등)을 잡는다. **마스킹된 영역(주석·문자열·달러 인용의 안쪽)은 보지 않는다.**
// **알려진 한계 — 이 목록이 전부라는 보증은 없다.**
//  · 조용히 지나가는 것: (a) 마스킹된 영역 안의 DDL — `DO $$ … $$`·`EXECUTE '…'`·`CREATE FUNCTION … AS $$ … $$` 본문 안의 CREATE/ALTER/DROP 은 ②에도 ③에도 잡히지 않는다(현재 마이그레이션에는
//    이 구문이 없다. 나타나면 이 판정을 신뢰하지 않는다). (b) 도메인 타입 — `CREATE DOMAIN … AS jsonb` 가 같은 텍스트에 있으면 그 `jsonb` 낱말이 세어져 FAIL 하지만, 도메인이 스캔 대상 밖에서
//    정의되고 열이 `jsonb` 낱말 없이 그 도메인을 쓰면 조용히 지나간다. (c) 한 ALTER 문장 안 action 의 실제 실행 순서가 위 처리 순서와 다를 때의 상태.
//    (d) **닫히지 않은 문자열 리터럴**(`'…`·`E'…\`, 잘못된 SQL) — 마스킹이 그 뒤 텍스트를 끝까지 가려, 뒤의 `jsonb` 열이 해석에도 ③에도 잡히지 않고 FAIL 도 나지 않는다(직접 입력으로 확인: 4가지 변형 모두 조용히 통과).
//    이 경우 `maskSql` 의 출력 길이도 입력보다 1 길다(`E'abc\` 로 끝날 때) — 소비처는 길이에 의존하지 않는다.
//  · 거짓 FAIL(안전한 쪽): 따옴표 식별자 이름에 `jsonb` 낱말이 든 열(`"my jsonb"`), 열이 아닌 곳의 `jsonb` 낱말(`CREATE FUNCTION … RETURNS jsonb`·`CREATE TYPE … AS ("a" jsonb)`·`USING CAST("c" AS jsonb)`),
//    비-ASCII 태그의 달러 인용(`$한$…$한$`) — 본문 안에 `);` 가 있어 뒤의 열이 잘릴 때만 FAIL 하고(본문에 `);` 가 없으면 정상 통과), 꼬리 절의 따옴표 식별자 `"inherits"`(INHERITS 로 오탐).
//  · 부정확해질 수 있는 것: 키가 `스키마.표.열 형식` 문자열이고 `DROP`/`RENAME` 이 접두 매칭이라, 이름에 공백·점이 든 표·열이 있으면 `DROP COLUMN "a"` 가 `"a b"` 를, `DROP TABLE "s"."t"` 가 `"s"."t.x"` 를 함께
//    건드린다(유효한 SQL 에서도). 닫는 `)` 가 없는 입력(잘못된 SQL)은 본문이 텍스트 끝까지 이어져 뒤 문장의 열이 앞 표로 섞인다.
//  · 열 목록 없이/물려받아 만들어지는 표(`LIKE`·`INHERITS`·`PARTITION OF`·`OF 타입`·`AS SELECT`)는 `unrecognized` 로 FAIL 한다(열을 해석할 수 없다).
const COLUMN = /"([^"]+)"\s+(jsonb(?:\[\])*)(?=[\s,)]|$)/gi;
const QUALIFIED = /^"([^"]+)"\."([^"]+)"/;
const CREATE_TABLE = /CREATE\s+(?:UNLOGGED\s+|(?:GLOBAL\s+|LOCAL\s+)?(?:TEMP|TEMPORARY)\s+)?TABLE\s+/gi;
const JSONB_TOKEN = /(?<!::\s*)\bjsonb\b/gi;
export type ParsedSql = { readonly columns: string[]; readonly unrecognized: string[] };

/** 주석과 문자열 리터럴의 내용을 같은 길이의 공백으로 가린다(줄바꿈은 유지). 따옴표 식별자는 그대로 둔다. */
export function maskSql(sql: string): string {
	const out: string[] = [];
	const n = sql.length;
	const blank = (ch: string | undefined) => (ch === "\n" ? "\n" : " ");
	let i = 0;
	while (i < n) {
		const c = sql[i];
		const d = sql[i + 1];
		if (c === "-" && d === "-") {
			while (i < n && sql[i] !== "\n") {
				out.push(" ");
				i++;
			}
			continue;
		}
		if (c === "/" && d === "*") {
			let depth = 1;
			out.push(" ", " ");
			i += 2;
			while (i < n && depth > 0) {
				if (sql[i] === "/" && sql[i + 1] === "*") {
					depth++;
					out.push(" ", " ");
					i += 2;
				} else if (sql[i] === "*" && sql[i + 1] === "/") {
					depth--;
					out.push(" ", " ");
					i += 2;
				} else {
					out.push(blank(sql[i]));
					i++;
				}
			}
			continue;
		}
		if (c === "'") {
			// `E'…'` 는 백슬래시 이스케이프를 쓴다.
			const escapes = /[Ee]/.test(sql[i - 1] ?? "") && !/[A-Za-z0-9_]/.test(sql[i - 2] ?? "");
			out.push("'");
			i++;
			while (i < n) {
				const ch = sql[i];
				if (escapes && ch === "\\") {
					out.push(" ", blank(sql[i + 1]));
					i += 2;
				} else if (ch === "'" && sql[i + 1] === "'") {
					out.push(" ", " ");
					i += 2;
				} else if (ch === "'") {
					out.push("'");
					i++;
					break;
				} else {
					out.push(blank(ch));
					i++;
				}
			}
			continue;
		}
		if (c === '"') {
			out.push('"');
			i++;
			while (i < n) {
				if (sql[i] === '"' && sql[i + 1] === '"') {
					out.push('"', '"');
					i += 2;
				} else if (sql[i] === '"') {
					out.push('"');
					i++;
					break;
				} else {
					out.push(sql[i] ?? " ");
					i++;
				}
			}
			continue;
		}
		if (c === "$" && !/[A-Za-z0-9_]/.test(sql[i - 1] ?? "")) {
			const tag = /^\$(?:[A-Za-z_]\w*)?\$/.exec(sql.slice(i))?.[0];
			if (tag !== undefined) {
				const close = sql.indexOf(tag, i + tag.length);
				const bodyEnd = close === -1 ? n : close;
				out.push(tag);
				for (let k = i + tag.length; k < bodyEnd; k++) out.push(blank(sql[k]));
				if (close !== -1) out.push(tag);
				i = close === -1 ? n : close + tag.length;
				continue;
			}
		}
		out.push(c ?? " ");
		i++;
	}
	return out.join("");
}

/** `open` 위치의 `(` 와 짝이 되는 `)` 의 위치 — 괄호 깊이를 세고 따옴표 식별자 안의 괄호는 건너뛴다(문자열·주석은 이미 가려져 있다). 짝이 없으면 -1. */
function matchingParen(text: string, open: number): number {
	let depth = 0;
	let double = false;
	for (let i = open; i < text.length; i++) {
		const c = text[i];
		if (double) {
			if (c === '"') {
				if (text[i + 1] === '"') i++;
				else double = false;
			}
		} else if (c === '"') double = true;
		else if (c === "(") depth++;
		else if (c === ")" && --depth === 0) return i;
	}
	return -1;
}

type Hit = { readonly index: number; readonly kind: "create" | "alter" | "drop"; readonly match: RegExpMatchArray };

export function parseJsonbColumns(sql: string): ParsedSql {
	const code = maskSql(sql);
	const found = new Set<string>();
	const tables = new Set<string>(); // `스키마.표.` — 지금까지 만들어진 표
	const unrecognized: string[] = [];
	let recognized = 0;
	const dropPrefix = (prefix: string) => {
		for (const key of [...found]) if (key.startsWith(prefix)) found.delete(key);
	};
	const movePrefix = (from: string, to: string) => {
		for (const key of [...found]) {
			if (key.startsWith(from)) {
				found.delete(key);
				found.add(to + key.slice(from.length));
			}
		}
	};
	const hits: Hit[] = [
		...[...code.matchAll(CREATE_TABLE)].map((match) => ({ index: match.index ?? 0, kind: "create" as const, match })),
		...[...code.matchAll(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?([^;]*)(?:;|$)/gi)].map((match) => ({ index: match.index ?? 0, kind: "alter" as const, match })),
		...[...code.matchAll(/DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([^;]*)(?:;|$)/gi)].map((match) => ({ index: match.index ?? 0, kind: "drop" as const, match })),
	].sort((a, b) => a.index - b.index);

	for (const hit of hits) {
		if (hit.kind === "create") {
			const chunk = code.slice(hit.index + hit.match[0].length);
			const head = /^(?:IF\s+NOT\s+EXISTS\s+)?("[^"]+"\."[^"]+")/i.exec(chunk);
			const qualified = head ? QUALIFIED.exec(head[1] ?? "") : null;
			if (!qualified) {
				unrecognized.push(`CREATE TABLE ${chunk.slice(0, 50).replace(/\s+/g, " ")}`);
				continue;
			}
			const prefix = `${qualified[1]}.${qualified[2]}.`;
			// 열 목록은 머리 뒤 첫 `(` 부터 그와 짝인 `)` 까지다 — 뒤의 꼬리 절(`TABLESPACE`·`WITH (…)`·`PARTITION BY`·`ON COMMIT`)이나 다음 문장으로 번지지 않는다.
			const afterHead = (head?.[0].length ?? 0);
			const statementTail = chunk.slice(afterHead).split(";")[0] ?? "";
			const open = /^\s*\(/.test(statementTail) ? afterHead + statementTail.indexOf("(") : -1;
			// 열 목록으로 시작하지 않는 형태(`AS SELECT`·`PARTITION OF`·`OF 타입`) 와 다른 표에서 열을 물려받는 형태(`LIKE`·`INHERITS`)는 jsonb 열을 해석할 수 없다 — 조용히 넘기지 않는다.
			if (open === -1) {
				unrecognized.push(`CREATE TABLE ${chunk.slice(0, 50).replace(/\s+/g, " ")} (열 목록으로 시작하지 않는다)`);
				tables.add(prefix);
				continue;
			}
			const close = matchingParen(chunk, open);
			const body = close === -1 ? chunk.slice(open + 1) : chunk.slice(open + 1, close);
			const tail = close === -1 ? "" : (chunk.slice(close + 1).split(";")[0] ?? "");
			if (/(?:^|,)\s*LIKE\b/i.test(body) || /\bINHERITS\b/i.test(tail)) {
				unrecognized.push(`CREATE TABLE ${chunk.slice(0, 50).replace(/\s+/g, " ")} (LIKE/INHERITS 로 열을 물려받는다)`);
			}
			const columns = [...body.matchAll(COLUMN)];
			recognized += columns.length;
			// `IF NOT EXISTS` 인데 이미 있는 표면 아무것도 하지 않는다(그 본문의 열은 실제로 만들어지지 않는다).
			if (/^IF\s+NOT\s+EXISTS/i.test(chunk) && tables.has(prefix)) continue;
			dropPrefix(prefix);
			tables.add(prefix);
			for (const m of columns) found.add(`${prefix}${m[1]} ${(m[2] ?? "").toLowerCase()}`);
		} else if (hit.kind === "drop") {
			for (const name of (hit.match[1] ?? "").matchAll(/"([^"]+)"\."([^"]+)"/g)) {
				const prefix = `${name[1]}.${name[2]}.`;
				dropPrefix(prefix);
				tables.delete(prefix);
			}
		} else {
			const rest = hit.match[1] ?? "";
			const split = /^("[^"]+"\."[^"]+"|\S+)\s*([\s\S]*)$/.exec(rest);
			const qualified = QUALIFIED.exec(split?.[1] ?? "");
			const actions = split?.[2] ?? "";
			if (qualified) {
				const prefix = `${qualified[1]}.${qualified[2]}.`;
				for (const a of actions.matchAll(/DROP\s+COLUMN\s+(?:IF\s+EXISTS\s+)?"([^"]+)"/gi)) dropPrefix(`${prefix}${a[1]} `);
				for (const a of actions.matchAll(/RENAME\s+COLUMN\s+"([^"]+)"\s+TO\s+"([^"]+)"/gi)) movePrefix(`${prefix}${a[1]} `, `${prefix}${a[2]} `);
				const renamed = /^\s*RENAME\s+TO\s+"([^"]+)"/i.exec(actions);
				if (renamed) {
					const next = `${qualified[1]}.${renamed[1]}.`;
					movePrefix(prefix, next);
					if (tables.delete(prefix)) tables.add(next);
				}
				if (/\bSET\s+SCHEMA\b/i.test(actions) && (tables.has(prefix) || [...found].some((k) => k.startsWith(prefix)))) {
					unrecognized.push(`ALTER TABLE ${rest.slice(0, 60).replace(/\s+/g, " ")} (SET SCHEMA 는 키를 옮기지 않는다)`);
				}
				for (const a of actions.matchAll(/ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?"([^"]+)"\s+(jsonb(?:\[\])*)(?=[\s,;)]|$)/gi)) {
					found.add(`${prefix}${a[1]} ${(a[2] ?? "").toLowerCase()}`);
					recognized++;
				}
				for (const a of actions.matchAll(/ALTER\s+COLUMN\s+"([^"]+)"\s+(?:SET\s+DATA\s+)?TYPE\s+("?\w+"?(?:\[\])*)/gi)) {
					// 열 형식이 바뀐다 — 그 열의 이전 jsonb 키는 지우고, 새 형식이 jsonb 면 다시 더한다.
					const columnPrefix = `${prefix}${a[1]} `;
					dropPrefix(columnPrefix);
					if (/^jsonb(?:\[\])*$/i.test(a[2] ?? "")) {
						found.add(columnPrefix + (a[2] ?? "").toLowerCase());
						recognized++;
					}
				}
			}
		}
	}
	// ③ 교차 점검 — 가린 SQL 의 jsonb 토큰이 해석한 열보다 많으면 해석하지 못한 jsonb 가 있다.
	const tokens = (code.match(JSONB_TOKEN) ?? []).length;
	if (tokens > recognized) unrecognized.push(`jsonb 토큰 ${tokens}개 중 ${recognized}개만 열로 해석했다`);
	return { columns: [...found].sort(), unrecognized };
}

/** 두 열 집합의 대칭 차이 — 생성 SQL 에만 있는 열과 커밋 마이그레이션에만 있는 열을 모두 어긋남으로 센다. */
export function diffColumns(generated: readonly string[], committed: readonly string[]): string[] {
	const g = new Set(generated);
	const c = new Set(committed);
	return [...generated.filter((x) => !c.has(x)).map((x) => `생성에만: ${x}`), ...committed.filter((x) => !g.has(x)).map((x) => `커밋에만: ${x}`)];
}

// 시작할 때 추출기와 비교 함수를 먼저 점검한다 — drizzle-kit 이 만들지 않는 형태까지 문자열로 먹여, 정규식이 좁아지거나 조용히 건너뛰는 일을 막는다.
function selfCheck(): void {
	const failures: string[] = [];
	const check = (name: string, sql: string, columns: string[], expectUnrecognized = false) => {
		const got = parseJsonbColumns(sql);
		if (JSON.stringify(got.columns) !== JSON.stringify(columns) || got.unrecognized.length > 0 !== expectUnrecognized) {
			failures.push(`${name}: 기대 ${JSON.stringify(columns)}·미인식 ${expectUnrecognized ? "있음" : "없음"}, 실제 ${JSON.stringify(got)}`);
		}
	};
	// ── CREATE ──
	check("기본", 'CREATE TABLE "s"."t" (\n\t"a" jsonb NOT NULL,\n\t"b" jsonb[]\n);', ["s.t.a jsonb", "s.t.b jsonb[]"]);
	check("IF NOT EXISTS", 'CREATE TABLE IF NOT EXISTS "s"."t" ("a" jsonb);', ["s.t.a jsonb"]);
	check("소문자(if not exists 포함)", 'create table if not exists "s"."t" ("a" jsonb);', ["s.t.a jsonb"]);
	check("대문자 JSONB 는 소문자로 정규화", 'CREATE TABLE "s"."t" ("a" JSONB);', ["s.t.a jsonb"]);
	check("UNLOGGED·TEMP", 'CREATE UNLOGGED TABLE "s"."t" ("a" jsonb);\nCREATE TEMP TABLE "s"."u" ("b" jsonb);', ["s.t.a jsonb", "s.u.b jsonb"]);
	check("CRLF", 'CREATE TABLE "s"."t" (\r\n\t"a" jsonb\r\n);', ["s.t.a jsonb"]);
	// 뒤에 다른 문장이 이어져야 구분된다 — 문장 끝을 못 찾으면 본문이 뒤 문장까지 번져 그 열이 이 표로 섞인다.
	check("`)` 와 `;` 사이 공백·줄바꿈", 'CREATE TABLE "s"."t" ("a" jsonb) \n ;\nALTER TABLE "s"."u" ADD COLUMN "c" jsonb NOT NULL;', ["s.t.a jsonb", "s.u.c jsonb"]);
	// 끝을 못 찾으면 나머지 전부를 본문으로 본다 — 마지막 글자까지 읽어야 한다(`jsonb[` 로 잘리면 못 읽는다).
	check("닫히지 않은 문장(끝을 못 찾음)", 'CREATE TABLE "s"."t" ("a" jsonb[]', ["s.t.a jsonb[]"]);
	// 꼬리 절 — 열 목록의 닫는 괄호 뒤(`TABLESPACE`·`WITH (…)`·`PARTITION BY`·`ON COMMIT`)에서 본문이 다음 문장으로 번지면 그 열이 앞 표 키로 섞인다.
	check("꼬리 절 TABLESPACE 뒤 다음 문장은 다른 표", 'CREATE TABLE "s"."t" ("a" jsonb) TABLESPACE pg_default;\nCREATE TABLE "s"."v" ("c" jsonb);', ["s.t.a jsonb", "s.v.c jsonb"]);
	check("꼬리 절 WITH (…) 뒤 ALTER 는 다른 표", 'CREATE TABLE "s"."t" ("a" jsonb) WITH (fillfactor=70);\nALTER TABLE "s"."u" ADD COLUMN "c" jsonb NOT NULL;', ["s.t.a jsonb", "s.u.c jsonb"]);
	check("꼬리 절 PARTITION BY RANGE (…)", 'CREATE TABLE "s"."t" ("a" jsonb, "k" int) PARTITION BY RANGE ("k");\nCREATE TABLE "s"."v" ("c" jsonb);', ["s.t.a jsonb", "s.v.c jsonb"]);
	check("꼬리 절 ON COMMIT DROP", 'CREATE TEMP TABLE "s"."t" ("a" jsonb) ON COMMIT DROP;\nCREATE TABLE "s"."v" ("c" jsonb);', ["s.t.a jsonb", "s.v.c jsonb"]);
	// E'…' 안에 `''` 와 `\'` 가 함께 있다 — `''` 쌍을 따로 다루지 않으면 따옴표 짝이 어긋나 뒤의 `);` 가 드러나고 열이 조용히 사라진다.
	check("E'…' 안의 `''` 와 `\\'` 가 함께 있는 문자열 속 `);`", `CREATE TABLE "s"."t" ("n" text DEFAULT E'a''b\\'c);d', "b" jsonb);`, ["s.t.b jsonb"]);
	check("E'…' 안의 `''` 와 `\\'` 가 함께 있는 문자열(둘째)", `CREATE TABLE "s"."t" ("n" text DEFAULT E'it''s \\' x);y', "b" jsonb);`, ["s.t.b jsonb"]);
	// 열을 물려받거나 열 목록 없이 만들어지는 표는 jsonb 열을 해석할 수 없다 — 조용히 넘기지 않는다.
	check("LIKE 만으로 만든 표는 미인식", 'CREATE TABLE "s"."u" (LIKE "s"."t");', [], true);
	check("LIKE 가 섞인 표는 열은 읽되 미인식", 'CREATE TABLE "s"."u" ("a" jsonb, LIKE "s"."t");', ["s.u.a jsonb"], true);
	check("INHERITS 는 미인식", 'CREATE TABLE "s"."u" ("x" int) INHERITS ("s"."t");', [], true);
	check("PARTITION OF 는 미인식", 'CREATE TABLE "s"."p" PARTITION OF "s"."t" FOR VALUES FROM (1) TO (2);', [], true);
	check("AS SELECT 는 미인식", `CREATE TABLE "s"."p" AS SELECT '{}'::jsonb AS "x";`, [], true);
	check("타입 표(OF 타입)는 미인식", 'CREATE TABLE "s"."p" OF "s"."ty";', [], true);
	check("열 안쪽의 `)` 뒤의 열(varchar(10))", 'CREATE TABLE "s"."t" ("n" varchar(10), "b" jsonb);', ["s.t.b jsonb"]);
	check("다차원", 'CREATE TABLE "s"."t" ("a" jsonb[][]);', ["s.t.a jsonb[][]"]);
	check("숫자·대문자 이름", 'CREATE TABLE "s"."t" ("payload_v2" jsonb, "responseBody" jsonb);', ["s.t.payload_v2 jsonb", "s.t.responseBody jsonb"]);
	check("따옴표 식별자 속 `);` 뒤의 열", 'CREATE TABLE "s"."t" ("a);b" jsonb, "c" jsonb);', ["s.t.a);b jsonb", "s.t.c jsonb"]);
	check("문자열 리터럴 속 `);` 뒤의 열", `CREATE TABLE "s"."t" ("a" jsonb, "n" text DEFAULT 'x);y', "b" jsonb);`, ["s.t.a jsonb", "s.t.b jsonb"]);
	check("E'…' 백슬래시 이스케이프 속 `);` 뒤의 열", `CREATE TABLE "s"."t" ("n" text DEFAULT E'a\\'b);c', "b" jsonb);`, ["s.t.b jsonb"]);
	check("달러 인용 속 `);` 뒤의 열", `CREATE TABLE "s"."t" ("n" text DEFAULT $$x);y$$, "b" jsonb);`, ["s.t.b jsonb"]);
	check("캐스트 기본값은 열이 아니고 토큰도 아니다", `CREATE TABLE "s"."t" ("a" jsonb DEFAULT '{}'::jsonb NOT NULL);`, ["s.t.a jsonb"]);
	check("문자열 속 jsonb 는 토큰이 아니다", `CREATE TABLE "s"."t" ("a" text DEFAULT 'jsonb');`, []);
	check("jsonb 아닌 열은 무시", 'CREATE TABLE "s"."t" ("a" text, "b" jsonbish text);', []);
	// ── 주석 ──
	check("주석 속 따옴표가 뒤의 문장을 흔들지 않는다", `CREATE TABLE "s"."t" ("a" jsonb); -- it's\nALTER TABLE "s"."u" ADD COLUMN "c" jsonb NOT NULL;`, ["s.t.a jsonb", "s.u.c jsonb"]);
	check("주석 속 CREATE TABLE 은 표가 아니다", `-- CREATE TABLE "s"."ghost" ("g" jsonb);\nCREATE TABLE "s"."t" ("a" jsonb);`, ["s.t.a jsonb"]);
	check("주석 속 `);` 가 뒤의 열을 가리지 않는다", `CREATE TABLE "s"."t" ("a" jsonb, -- note );\n"b" jsonb);`, ["s.t.a jsonb", "s.t.b jsonb"]);
	check("블록 주석", `CREATE TABLE "s"."t" ("a" jsonb /* "x" jsonb */, "b" jsonb);`, ["s.t.a jsonb", "s.t.b jsonb"]);
	// ── ALTER ──
	// `NOT NULL` 이 붙어야 한다 — `jsonb;` 는 열 정규식의 lookahead 에 걸리지 않아 본문 절단이 틀려도 같은 결과가 나와 구분력이 없다.
	check("한 줄 문장 뒤의 ALTER 는 다른 표로 귀속", 'CREATE TABLE "s"."t" ("a" jsonb);\nALTER TABLE "s"."u" ADD COLUMN "c" jsonb NOT NULL;', ["s.t.a jsonb", "s.u.c jsonb"]);
	check("ALTER ADD COLUMN(소문자)", 'alter table "s"."u" add column "c" jsonb;', ["s.u.c jsonb"]);
	check("ALTER ADD COLUMN(대문자 JSONB)", 'ALTER TABLE "s"."u" ADD COLUMN "c" JSONB;', ["s.u.c jsonb"]);
	check("ALTER ADD COLUMN jsonb[]", 'ALTER TABLE "s"."u" ADD COLUMN "c" jsonb[];', ["s.u.c jsonb[]"]);
	check("여러 줄 ALTER", 'ALTER TABLE "s"."u"\n\tADD COLUMN "c" jsonb\n\tNOT NULL;', ["s.u.c jsonb"]);
	check("끝의 `;` 없는 ALTER", 'ALTER TABLE "s"."u" ADD COLUMN "c" jsonb NOT NULL', ["s.u.c jsonb"]);
	check("ALTER IF EXISTS ONLY(PostgreSQL 문법의 순서)", 'ALTER TABLE IF EXISTS ONLY "s"."u" ADD COLUMN "a" jsonb;', ["s.u.a jsonb"]);
	check("ALTER ONLY·ADD COLUMN IF NOT EXISTS", 'ALTER TABLE ONLY "s"."u" ADD COLUMN IF NOT EXISTS "c" jsonb;', ["s.u.c jsonb"]);
	check("ALTER COLUMN TYPE jsonb", 'ALTER TABLE "s"."u" ALTER COLUMN "c" TYPE jsonb;\nALTER TABLE "s"."u" ALTER COLUMN "d" SET DATA TYPE jsonb[];', ["s.u.c jsonb", "s.u.d jsonb[]"]);
	check("ALTER COLUMN TYPE jsonb USING 캐스트", 'ALTER TABLE "s"."u" ALTER COLUMN "c" TYPE jsonb USING "c"::jsonb;', ["s.u.c jsonb"]);
	// ── 여러 마이그레이션을 이어 붙인 텍스트의 최종 상태 ──
	check("뒤 마이그레이션이 jsonb 를 text 로 바꾸면 키가 사라진다", 'CREATE TABLE "s"."u" ("c" jsonb);\n--> statement-breakpoint\nALTER TABLE "s"."u" ALTER COLUMN "c" SET DATA TYPE text;', []);
	check("뒤 마이그레이션이 text 를 jsonb 로 바꾸면 키가 생긴다", 'CREATE TABLE "s"."u" ("c" text);\nALTER TABLE "s"."u" ALTER COLUMN "c" SET DATA TYPE jsonb;', ["s.u.c jsonb"]);
	check("DROP COLUMN", 'CREATE TABLE "s"."u" ("c" jsonb, "d" jsonb);\nALTER TABLE "s"."u" DROP COLUMN "c";', ["s.u.d jsonb"]);
	check("ADD 후 DROP COLUMN IF EXISTS", 'ALTER TABLE "s"."u" ADD COLUMN "c" jsonb NOT NULL;\nALTER TABLE "s"."u" DROP COLUMN IF EXISTS "c";', []);
	check("RENAME COLUMN", 'CREATE TABLE "s"."u" ("c" jsonb);\nALTER TABLE "s"."u" RENAME COLUMN "c" TO "d";', ["s.u.d jsonb"]);
	check("RENAME TO(표 이름 변경)", 'CREATE TABLE "s"."u" ("c" jsonb);\nALTER TABLE "s"."u" RENAME TO "v";', ["s.v.c jsonb"]);
	check("DROP TABLE", 'CREATE TABLE "s"."u" ("c" jsonb);\nDROP TABLE "s"."u";', []);
	check("DROP TABLE 뒤 jsonb 없이 다시 CREATE", 'CREATE TABLE "s"."u" ("c" jsonb);\nDROP TABLE IF EXISTS "s"."u";\nCREATE TABLE "s"."u" ("c" text);', []);
	// 문장은 **나타난 순서대로** 처리해야 한다 — CREATE 를 먼저 모아 처리하면 DROP 이 뒤에 와서 새 표를 지운다.
	check("DROP TABLE 뒤의 CREATE TABLE 은 새 표다", 'DROP TABLE IF EXISTS "s"."u";\nCREATE TABLE "s"."u" ("c" jsonb);', ["s.u.c jsonb"]);
	check("이미 있는 표의 CREATE TABLE IF NOT EXISTS 는 아무것도 바꾸지 않는다", 'CREATE TABLE "s"."u" ("c" jsonb);\nCREATE TABLE IF NOT EXISTS "s"."u" ("c" text);', ["s.u.c jsonb"]);
	check("jsonb 키가 걸린 표의 SET SCHEMA 는 미인식", 'CREATE TABLE "s"."u" ("c" jsonb);\nALTER TABLE "s"."u" SET SCHEMA "z";', ["s.u.c jsonb"], true);
	// ── 마스킹 밖에서 열로 해석되지 않은 jsonb 는 미인식으로 올린다(마스킹된 영역 안은 보지 않는다 — README 의 알려진 한계) ──
	check("스키마 없는 표는 미인식", 'CREATE TABLE "t" ("a" jsonb);', [], true);
	check("스키마 없는 ALTER 는 미인식", 'ALTER TABLE "t" ADD COLUMN "c" jsonb;', [], true);
	check("캐스트 기본값의 ADD COLUMN(jsonb 열 아님)은 미인식", `ALTER TABLE "s"."u" ADD COLUMN "c" text DEFAULT '{}'::jsonb;`, [], false);
	check("스키마 한정 타입 pg_catalog.jsonb 는 미인식", 'CREATE TABLE "s"."t" ("a" pg_catalog.jsonb);', [], true);
	check("따옴표 타입 \"jsonb\" 는 미인식", 'CREATE TABLE "s"."t" ("a" "jsonb");', [], true);
	check("크기 지정 jsonb[3] 은 미인식", 'CREATE TABLE "s"."t" ("a" jsonb[3]);', [], true);
	check("ALTER COLUMN TYPE 스키마 한정 jsonb 는 미인식", 'ALTER TABLE "s"."u" ALTER COLUMN "c" TYPE "pg_catalog"."jsonb";', [], true);
	check("CAST(… AS jsonb) 는 미인식", 'CREATE TABLE "s"."t" ("a" text DEFAULT CAST(\'{}\' AS jsonb));', [], true);
	check("jsonb 함수 이름뿐인 제약은 미인식 아님", `ALTER TABLE "s"."u" ADD CONSTRAINT x CHECK (jsonb_typeof("c") = 'object');`, []);
	const diff = (name: string, generated: string[], committed: string[], expected: string[]) => {
		const got = diffColumns(generated, committed);
		if (JSON.stringify(got) !== JSON.stringify(expected)) failures.push(`diffColumns ${name}: 기대 ${JSON.stringify(expected)}, 실제 ${JSON.stringify(got)}`);
	};
	diff("같음", ["s.t.a jsonb"], ["s.t.a jsonb"], []);
	diff("커밋에만 있는 열(스키마가 jsonb 를 text 로 옮김)", ["s.t.a jsonb"], ["s.t.a jsonb", "s.t.b jsonb"], ["커밋에만: s.t.b jsonb"]);
	diff("생성에만 있는 열", ["s.t.a jsonb", "s.t.b jsonb"], ["s.t.a jsonb"], ["생성에만: s.t.b jsonb"]);
	diff("스칼라와 배열은 다르다", ["s.t.a jsonb[]"], ["s.t.a jsonb"], ["생성에만: s.t.a jsonb[]", "커밋에만: s.t.a jsonb"]);
	if (failures.length > 0) {
		console.error(`추출기 자체 점검 실패 — 판정을 신뢰할 수 없어 실행하지 않는다:\n${failures.map((f) => `  - ${f}`).join("\n")}`);
		process.exit(1);
	}
}
selfCheck();

// ── 시작 전 점검: 빈 입력이 "검사 0건 = 전부 통과" 로 끝나지 않게 한다 ─────────────────────────────────
if (nodes.length === 0) {
	console.error("NODE_BINS 에서 Node 실행 파일을 하나도 얻지 못했다 — 검사를 하지 않았으므로 실패로 끝낸다");
	process.exit(1);
}
if (!existsSync(kit)) {
	console.error(`drizzle-kit 이 없다(${kit}) — 이 폴더에서 \`bun install\` 을 먼저 실행한다`);
	process.exit(1);
}
if (!existsSync(join(repo, "node_modules/@pf"))) {
	console.error("저장소 루트의 워크스페이스가 설치돼 있지 않다 — 저장소 루트에서 `bun install` 을 먼저 실행한다(스키마가 @pf/db 를 루트 node_modules 로 해석한다)");
	process.exit(1);
}

// ── 중단·예외: 어떤 이유로 끝나도 임시 디렉토리·자식 프로세스·반쯤 쓴 증거 디렉토리를 남기지 않고, 원래 이유를 가리지 않는다 ──────────
const tempDirs = new Set<string>();
const children = new Set<{ kill(): void }>();
let evidenceDir: string | undefined;

/** 정리를 단계마다 따로 시도하고 실패한 것의 설명을 모아 돌려준다 — 한 단계의 실패가 다음 단계와 원래 오류 메시지를 삼키지 않게. */
function cleanup(): string[] {
	const problems: string[] = [];
	const attempt = (what: string, fn: () => void) => {
		try {
			fn();
		} catch (error) {
			problems.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
		}
	};
	for (const child of children) attempt("자식 프로세스 종료", () => child.kill());
	for (const dir of tempDirs) attempt(`임시 디렉토리 삭제 ${dir}`, () => rmSync(dir, { recursive: true, force: true }));
	// 판정 요약(.txt)이 없는 증거 디렉토리는 중단된 실행의 잔재라 지운다 — 반쯤 쓴 증거가 남지 않게.
	const evidence = evidenceDir;
	if (evidence !== undefined && !existsSync(`${evidence}.txt`)) attempt(`증거 디렉토리 삭제 ${evidence}`, () => rmSync(evidence, { recursive: true, force: true }));
	return problems;
}

/** 정리하고 원래 이유를 출력한 뒤 반드시 `code` 로 끝낸다. 정리 실패는 이유 뒤에 덧붙인다. */
function die(code: number, reason: string): never {
	const problems = cleanup();
	console.error(`${reason}\n${problems.length === 0 ? "임시 디렉토리와 자식 프로세스를 정리하고 중단한다(결과 없음)" : "정리를 마치지 못했다 — 아래를 직접 확인한다"}`);
	for (const problem of problems) console.error(`  정리 실패 — ${problem}`);
	process.exit(code);
}
for (const event of ["uncaughtException", "unhandledRejection"] as const) {
	process.on(event, (error) => die(1, `${event}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`));
}
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
	process.on(signal, () => die(code, signal));
}

type Target =
	| { name: string; kind: "module"; schema: string; migrations: string }
	| { name: string; kind: "control-old-import"; schema: string }
	| { name: string; kind: "extractor-selftest"; schema: string };

const targets: readonly Target[] = [
	{ name: "events", kind: "module", schema: join(repo, "modules/events/src/adapter/postgres/schema.ts"), migrations: join(repo, "modules/events/migrations") },
	{ name: "identity", kind: "module", schema: join(repo, "modules/identity/src/adapter/postgres/schema.ts"), migrations: join(repo, "modules/identity/migrations") },
	{ name: "control-old-import", kind: "control-old-import", schema: join(here, "control/schema-old-import.ts") },
	{ name: "extractor-selftest", kind: "extractor-selftest", schema: join(here, "control/schema-jsonb-variants.ts") },
];

async function run(cmd: string[], cwd: string) {
	const proc = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
	children.add(proc);
	try {
		const [stdout, stderr, exit] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
		return { stdout, stderr, exit };
	} finally {
		children.delete(proc);
	}
}

// 증거 디렉토리를 만들기 전에 모든 Node 를 먼저 확인한다 — 실행할 수 없는 경로가 빈 증거만 남기지 않게.
const nodeVersions: string[] = [];
for (const node of nodes) {
	try {
		const probe = await run([node, "--version"], here);
		if (probe.exit !== 0) throw new Error(`종료 코드 ${probe.exit}: ${probe.stderr.trim()}`);
		nodeVersions.push(probe.stdout.trim());
	} catch (error) {
		console.error(`Node 를 실행하지 못했다: ${node} — ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	}
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
// 증거는 기본으로 이 폴더의 results/ 에 쓴다. RESULTS_DIR 로 다른 곳을 줄 수 있다(스크립트 자체를 시험할 때 저장소에 증거를 쌓지 않으려고).
const evidence = join(process.env.RESULTS_DIR ?? join(here, "results"), `run-${stamp}`);
mkdirSync(evidence, { recursive: true });
evidenceDir = evidence;

const lines: string[] = [];
let allExpected = true;
for (const [index, node] of nodes.entries()) {
	const nodeVersion = nodeVersions[index] ?? "unknown";
	for (const target of targets) {
		const work = mkdtempSync(join(tmpdir(), "dk-spike-"));
		tempDirs.add(work);
		try {
			const config = join(work, "drizzle.config.ts");
			const out = join(work, "out");
			writeFileSync(
				config,
				`import { defineConfig } from ${JSON.stringify(join(here, "node_modules/drizzle-kit/index.js"))};
export default defineConfig({ dialect: "postgresql", schema: ${JSON.stringify(target.schema)}, out: ${JSON.stringify(out)} });
`,
			);
			const result = await run([node, kit, "generate", `--config=${config}`], here);
			const text = `${result.stdout}${result.stderr}`;
			// 같은 Node 를 두 번 줘도 덮어쓰지 않게 순번을 앞에 붙인다. 요약 전 원문을 그대로 둔다(ADR-050).
			const label = `${index + 1}-${nodeVersion.replace(/^v/, "node")}-${target.name}`;
			writeFileSync(join(evidence, `${label}.stdout.txt`), result.stdout);
			writeFileSync(join(evidence, `${label}.stderr.txt`), result.stderr);
			const sqlFiles = existsSync(out) ? readdirSync(out).filter((f) => f.endsWith(".sql")) : [];
			let sql = "";
			for (const file of sqlFiles) {
				sql += `${readFileSync(join(out, file), "utf8")}\n`;
				cpSync(join(out, file), join(evidence, `${label}.${file}`));
			}
			const generated = sqlFiles.length > 0 && text.includes("Your SQL migration file");
			const noBun = text.includes("Cannot find module 'bun'");
			const parsed = parseJsonbColumns(sql);
			const columns = parsed.columns;
			let missing: string[] = [];
			let matches: boolean;
			if (target.kind === "module") {
				// 생성된 jsonb 열과 커밋된 마이그레이션의 jsonb 열이 **같은 집합**이어야 한다(schema.ts 머리 주석: 열 이름·타입이 SQL 과 같아야 하고, 옮기지 않는 것은 CHECK·UNIQUE·FK·인덱스뿐이다).
				// 한쪽에만 있는 열은 어느 쪽이든 결함이다 — 스키마가 jsonb 를 text 로 옮겼거나, 마이그레이션에 열을 더하고 스키마에 안 옮긴 것이다.
				// 마이그레이션은 파일 이름순(= _journal.json 순서, drizzle-kit 의 `0000_`·`0001_` 접두)으로 이어 붙여 **한 번** 해석한다 — 뒤 파일의 ALTER·DROP 이 앞 파일이 만든 열에 작용해 최종 상태가 나온다.
				const committed = parseJsonbColumns(
					readdirSync(target.migrations)
						.filter((f) => f.endsWith(".sql"))
						.sort()
						.map((f) => readFileSync(join(target.migrations, f), "utf8"))
						.join("\n"),
				);
				missing = [
					...diffColumns(columns, committed.columns),
					...[...parsed.unrecognized, ...committed.unrecognized].map((u) => `미인식: ${u}`),
				];
				matches = generated && columns.length > 0 && missing.length === 0;
			} else if (target.kind === "control-old-import") {
				matches = !generated && noBun;
			} else {
				missing = [
					...EXPECTED_VARIANTS.filter((c) => !columns.includes(c)),
					...columns.filter((c) => !EXPECTED_VARIANTS.includes(c)),
					...parsed.unrecognized.map((u) => `미인식: ${u}`),
				];
				matches = generated && missing.length === 0;
			}
			allExpected &&= matches;
			// drizzle-kit 은 스키마 로드에 실패해도 종료 코드 0 을 낸다 — 판정은 출력으로 한다.
			lines.push(
				`${matches ? "PASS" : "FAIL"} ${nodeVersion} ${target.name} exit=${result.exit} sql파일=${sqlFiles.length} jsonb열=${JSON.stringify(columns)} 어긋남=${JSON.stringify(missing)} cannotFindBun=${noBun}`,
			);
			lines.push(...text.split("\n").filter((l) => /tables|columns|Your SQL|Cannot find module|Error/.test(l)).map((l) => `    ${l.trim()}`));
		} finally {
			// 여기서 던지면 try 안의 원래 예외를 덮는다 — 삭제가 실패하면 tempDirs 에 남겨 두고, 종료할 때 cleanup() 이 이유와 함께 보고한다.
			try {
				rmSync(work, { recursive: true, force: true });
				tempDirs.delete(work);
			} catch {
				// tempDirs 에 남아 있다.
			}
		}
	}
}
// 정상 경로에서 임시 디렉토리를 못 지웠으면 성공으로 끝내지 않는다 — 어디에 무엇이 남았는지 보고하고 종료 1.
if (tempDirs.size > 0) die(1, "임시 디렉토리를 지우지 못했다");
writeFileSync(`${evidence}.txt`, `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
console.log(`\n판정 요약: ${evidence}.txt\n원문·생성 SQL: ${evidence}/`);
process.exit(allExpected ? 0 : 1);
