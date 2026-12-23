// 앞으로만 호환 검사 시험(TD-17 17-2) — 판정 순수 함수(L2)와 임시 git 저장소 왕복.
// 임시 저장소는 저장소 밖(os.tmpdir)이다 — 바깥 bun test 가 집어 가지 않게(check-migration-immutable.test.ts 와 같은 이유).
import { afterEach, describe, expect, test } from "bun:test";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	ADDITIVE_RULE_IDS,
	formatFinding,
	judgeAdditive,
	runAdditiveCheck,
} from "./check-migration-additive.ts";

const PATH = "modules/alpha/migrations/0001_next.sql";
const REPO = fileURLToPath(new URL("../", import.meta.url));

function judge(sql: string) {
	return judgeAdditive([{ path: PATH, sql }]);
}

function rules(sql: string): string[] {
	return judge(sql).map((finding) => finding.rule);
}

describe("통과하는 문장", () => {
	const passing: ReadonlyArray<string> = [
		'CREATE SCHEMA IF NOT EXISTS "alpha";',
		'CREATE TABLE "alpha"."t" ("id" uuid PRIMARY KEY, "n" text NOT NULL);',
		'CREATE INDEX "t_n_idx" ON "alpha"."t" ("n");',
		'ALTER TABLE "alpha"."t" ADD COLUMN "c" text;',
		'ALTER TABLE "alpha"."t" ADD COLUMN "c" text DEFAULT \'x\' NOT NULL;',
		'ALTER TABLE "alpha"."t" ADD COLUMN "c" numeric(10, 2), ADD COLUMN "d" text;',
		"COMMENT ON TABLE alpha.t IS 'DROP TABLE alpha.t;';",
		"-- DROP TABLE alpha.t;\n",
	];
	for (const sql of passing) {
		test(sql.trim(), () => {
			expect(judge(sql)).toEqual([]);
		});
	}

	test("같은 파일에서 만든 표에는 제약·유일 인덱스를 더해도 된다", () => {
		expect(
			judge(
				[
					'CREATE TABLE "alpha"."t" ("id" int);',
					"--> statement-breakpoint",
					'ALTER TABLE alpha.t ADD CONSTRAINT "c" CHECK (id > 0);',
					"--> statement-breakpoint",
					'CREATE UNIQUE INDEX "u" ON "alpha"."t" ("id");',
				].join("\n"),
			),
		).toEqual([]);
	});
});

describe("막는 문장", () => {
	const blocked: ReadonlyArray<readonly [string, string]> = [
		['DROP TABLE "alpha"."t";', "MA-statement"],
		["UPDATE alpha.t SET n = 'x';", "MA-statement"],
		["CREATE TABLE alpha.p PARTITION OF alpha.t DEFAULT;", "MA-statement"],
		['ALTER TABLE "alpha"."t" DROP COLUMN "c";', "MA-alter-existing"],
		['ALTER TABLE "alpha"."t" RENAME COLUMN "c" TO "d";', "MA-alter-existing"],
		[
			'ALTER TABLE "alpha"."t" ALTER COLUMN "c" SET NOT NULL;',
			"MA-alter-existing",
		],
		[
			'ALTER TABLE "alpha"."t" ADD CONSTRAINT "k" CHECK (char_length("c") <= 40);',
			"MA-alter-existing",
		],
		[
			'ALTER TABLE "alpha"."t" ADD COLUMN "c" text, DROP COLUMN "d";',
			"MA-alter-existing",
		],
		['CREATE UNIQUE INDEX "u" ON "alpha"."t" ("c");', "MA-alter-existing"],
		['ALTER TABLE "alpha"."t" ADD COLUMN "c" text NOT NULL;', "MA-column"],
		[
			'ALTER TABLE "alpha"."t" ADD COLUMN "default" text NOT NULL;',
			"MA-column",
		],
		[
			'ALTER TABLE "alpha"."t" ADD COLUMN "c" text DEFAULT NULL NOT NULL;',
			"MA-column",
		],
		['ALTER TABLE "alpha"."t" ADD COLUMN "c" text UNIQUE;', "MA-column"],
	];
	for (const [sql, rule] of blocked) {
		test(`${rule}: ${sql}`, () => {
			expect(rules(sql)).toEqual([rule]);
		});
	}

	test("모든 규칙 ID 에 막는 표본이 있다", () => {
		expect(new Set(blocked.map(([, rule]) => rule))).toEqual(
			new Set(ADDITIVE_RULE_IDS),
		);
	});

	test("IF NOT EXISTS 로 만든 표는 이미 있던 표일 수 있어 새 표로 보지 않는다", () => {
		expect(
			rules(
				"CREATE TABLE IF NOT EXISTS alpha.t (id int);\nALTER TABLE alpha.t DROP COLUMN n;",
			),
		).toEqual(["MA-alter-existing"]);
	});

	test("따옴표 이름 속의 세미콜론으로 문장이 갈라지지 않는다", () => {
		expect(rules('DROP TABLE "alpha"."a;b";')).toEqual(["MA-statement"]);
	});

	// 달러 인용 본문의 따옴표·주석 기호가 뒤의 문장을 삼키면 안 된다.
	for (const literal of [
		"$$user's table$$",
		"$$glob /* x$$",
		"$$a -- b$$",
		"$tag$it's$tag$",
	]) {
		test(`달러 인용 ${literal} 뒤의 문장도 검사한다`, () => {
			expect(
				rules(`COMMENT ON TABLE alpha.t IS ${literal}; DROP TABLE alpha.t;`),
			).toEqual(["MA-statement"]);
		});
	}
});

describe("문장 경계와 기본값", () => {
	// drizzle 은 이 표시에서 파일을 갈라 조각마다 실행한다 — 앞 문장에 `;` 가 없어도 다른 문장이다.
	for (const first of [
		"CREATE TABLE alpha.n (x int)",
		"ALTER TABLE alpha.t ADD COLUMN c text",
		"COMMENT ON TABLE alpha.t IS 'x'",
		"CREATE INDEX i ON alpha.t (c)",
	]) {
		test(`; 없이 statement-breakpoint 로 나눈 ${first} 뒤의 문장도 검사한다`, () => {
			const found = judge(
				`${first}\n--> statement-breakpoint\nDROP TABLE alpha.t;`,
			);
			expect(found.map((f) => [f.rule, f.line])).toEqual([["MA-statement", 3]]);
		});
	}

	test("statement-breakpoint 와 같은 줄에 붙은 문장도 주석으로 지우지 않는다", () => {
		for (const sql of [
			"--> statement-breakpoint DROP TABLE alpha.t;",
			"-- n --> statement-breakpoint DROP TABLE alpha.t;",
		]) {
			expect(rules(sql)).toEqual(["MA-statement"]);
		}
	});

	test("줄바꿈으로 이어 붙인 E 문자열은 조각마다 백슬래시 규칙을 쓴다", () => {
		expect(
			rules(
				"COMMENT ON TABLE alpha.t IS E'x'\n'\\''; DROP TABLE alpha.t; --';",
			),
		).toEqual(["MA-statement"]);
	});

	for (const tail of ["·", "😀"]) {
		test(`비ASCII 문자 ${tail} 로 끝나는 이름 뒤의 $$ 는 달러 인용이 아니다`, () => {
			expect(
				rules(
					`CREATE TABLE alpha.x${tail}$$ (i int); DROP TABLE alpha.t; CREATE TABLE alpha.y${tail}$$ (i int);`,
				),
			).toEqual(["MA-statement"]);
		});
	}

	// PostgreSQL 은 ASCII 밖의 문자를 모두 이름·달러 태그의 글자로 읽는다. 마지막은 조합 문자(NFD)다.
	for (const mark of ["·", "😀", "e\u0301"]) {
		test(`달러 태그 $${mark}$ 의 본문이 뒤의 문장을 삼키지 않는다`, () => {
			expect(
				rules(
					`COMMENT ON TABLE alpha.t IS $${mark}$'$${mark}$; DROP TABLE alpha.t; --'`,
				),
			).toEqual(["MA-statement"]);
		});

		test(`이름 alpha.t${mark} 는 alpha.t 와 다른 표다`, () => {
			expect(
				rules(
					`CREATE TABLE alpha.t${mark} (i int); ALTER TABLE alpha.t DROP COLUMN n;`,
				),
			).toEqual(["MA-alter-existing"]);
		});
	}

	for (const action of [
		"ATTACH PARTITION alpha.t FOR VALUES FROM (0) TO (10)",
		"INHERIT alpha.t",
	]) {
		test(`새 표의 ${action} 는 기존 표를 바꾼다`, () => {
			expect(
				rules(
					`CREATE TABLE alpha.p (n int) PARTITION BY RANGE (n); ALTER TABLE alpha.p ${action};`,
				),
			).toEqual(["MA-alter-existing"]);
		});
	}

	test("새 표의 NO INHERIT 제약은 막지 않는다", () => {
		expect(
			rules(
				"CREATE TABLE alpha.p (n int); ALTER TABLE alpha.p ADD CONSTRAINT k CHECK (n > 0) NO INHERIT;",
			),
		).toEqual([]);
	});

	test("CR 만 쓰는 줄 끝에서도 줄 주석은 끝난다", () => {
		expect(rules("-- note\rDROP TABLE alpha.t;")).toEqual(["MA-statement"]);
	});

	for (const value of [
		"(NULL)",
		"((null))",
		"(NULL::text)",
		"CAST(NULL AS text)",
	]) {
		test(`NOT NULL DEFAULT ${value} 는 기본값이 없는 것과 같다`, () => {
			expect(
				rules(
					`ALTER TABLE alpha.t ADD COLUMN c text NOT NULL DEFAULT ${value};`,
				),
			).toEqual(["MA-column"]);
		});
	}
});

describe("-- compat: 예외", () => {
	const DROP = "ALTER TABLE alpha.t DROP COLUMN n;";

	test("문장 바로 위에 이유를 적으면 예외로 남고 이유가 출력에 나온다", () => {
		const [finding, ...rest] = judge(
			`CREATE SCHEMA x;\n--> statement-breakpoint\n-- compat: 직전 릴리스가 n 을 더 읽지 않는다\n${DROP}`,
		);
		expect(rest).toEqual([]);
		expect(finding?.reason).toBe("직전 릴리스가 n 을 더 읽지 않는다");
		expect(finding === undefined ? "" : formatFinding(finding)).toBe(
			`예외 MA-alter-existing ${PATH}:4 (기존 표 alpha.t 에 컬럼 추가가 아닌 변경을 한다) — 직전 릴리스가 n 을 더 읽지 않는다`,
		);
	});

	test("이유가 짧으면 위반이다", () => {
		const [finding] = judge(`-- compat: 괜찮음\n${DROP}`);
		expect(finding?.reason).toBeNull();
		expect(finding?.detail).toContain("10자보다 짧다");
	});

	test("예외는 바로 다음 문장 하나에만 걸린다", () => {
		const findings = judge(
			`-- compat: 직전 릴리스가 n 을 더 읽지 않는다\n${DROP}\nDROP TABLE alpha.u;`,
		);
		expect(findings.map((finding) => finding.reason === null)).toEqual([
			false,
			true,
		]);
	});

	test("앞 문장의 꼬리 주석은 다음 문장의 이유가 아니다", () => {
		const [finding] = judge(
			`CREATE SCHEMA x; -- compat: 앞 문장에 붙은 꼬리 주석이다\n${DROP}`,
		);
		expect(finding?.reason).toBeNull();
	});
});

describe("저장소의 마이그레이션", () => {
	function repoFile(path: string) {
		return { path, sql: readFileSync(join(REPO, path), "utf8") };
	}

	test("첫 마이그레이션 둘은 통과하고 기존 표를 좁히는 0001 은 걸린다", () => {
		expect(
			judgeAdditive([
				repoFile("modules/events/migrations/0000_audit_log.sql"),
				repoFile("modules/identity/migrations/0000_identity.sql"),
			]),
		).toEqual([]);
		expect(
			judgeAdditive([
				repoFile(
					"modules/identity/migrations/0001_display_name_length_check.sql",
				),
			]).map((finding) => finding.rule),
		).toEqual(["MA-alter-existing"]);
	});
});

describe("runAdditiveCheck (임시 git 저장소)", () => {
	const roots: string[] = [];
	afterEach(() => {
		for (const root of roots.splice(0)) {
			rmSync(root, { recursive: true, force: true });
		}
	});

	test("기준 뒤에 더한 파일만 판정한다", () => {
		const root = mkdtempSync(join(tmpdir(), "pf-additive-"));
		roots.push(root);
		const git = (...args: string[]) => {
			const child = Bun.spawnSync(["git", ...args], {
				cwd: root,
				env: {
					PATH: process.env.PATH ?? "",
					HOME: root,
					GIT_CONFIG_NOSYSTEM: "1",
					GIT_AUTHOR_NAME: "t",
					GIT_AUTHOR_EMAIL: "t@example.test",
					GIT_COMMITTER_NAME: "t",
					GIT_COMMITTER_EMAIL: "t@example.test",
				},
				stderr: "pipe",
			});
			if (child.exitCode !== 0) {
				throw new Error(child.stderr.toString());
			}
		};
		const commit = (path: string, content: string) => {
			mkdirSync(dirname(join(root, path)), { recursive: true });
			writeFileSync(join(root, path), content);
			git("add", "-A");
			git("commit", "-q", "-m", path);
		};
		git("init", "-q", "-b", "main");
		commit("modules/alpha/migrations/0000_old.sql", "DROP TABLE alpha.old;");
		git("checkout", "-q", "-b", "feature");
		commit(PATH, "DROP TABLE alpha.t;");
		commit("modules/alpha/migrations/fixtures/x.sql", "DROP TABLE alpha.x;");

		const report = runAdditiveCheck(root, "main");
		expect(report.files).toBe(1);
		expect(report.findings.map((finding) => finding.path)).toEqual([PATH]);
	}, 20_000);
});
