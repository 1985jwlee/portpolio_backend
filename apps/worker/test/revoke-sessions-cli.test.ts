// 세션 폐기 CLI(L2, S2-6) — 인자 해석과 실행 흐름. apps/*/test 는 @pf/identity 를 임포트하지 않는다(B13).
import { describe, expect, test } from "bun:test";
import { PermanentError, Result, TransientError } from "@pf/kernel";
import { createCommands, EXIT_USAGE, runCli } from "../src/cli/run-cli.ts";
import {
	parseRevokeSessionsArgs,
	type RevokeCliOptions,
	type RevokeSessionsCliDeps,
	runRevokeSessions,
} from "../src/compose/revoke-sessions.ts";

const ID = "01900000-0000-7000-8000-0000000000aa";
const TRACE = "00000000-0000-7000-8000-000000000001";

type Outcome = Awaited<ReturnType<RevokeSessionsCliDeps["revoke"]["execute"]>>;

async function run(
	options: RevokeCliOptions,
	over: { outcome?: Outcome; confirmed?: boolean } = {},
) {
	const calls: unknown[] = [];
	let confirms = 0;
	const lines: string[] = [];
	const code = await runRevokeSessions(
		options,
		{
			revoke: {
				execute: async (_ctx, input) => {
					calls.push(input);
					return over.outcome ?? Result.ok({ count: 3 });
				},
			},
			ids: { next: () => TRACE },
			confirm: async () => {
				confirms += 1;
				return over.confirmed ?? false;
			},
		},
		(line) => lines.push(line),
	);
	return { code, calls, confirms, out: lines.join("\n") };
}

const ALL: RevokeCliOptions = {
	scope: { kind: "all" },
	dryRun: false,
	yes: false,
};

describe("revoke-sessions 인자 해석", () => {
	test.each<[string[], RevokeCliOptions]>([
		[["--all"], ALL],
		[["--all", "--yes"], { ...ALL, yes: true }],
		[["--dry-run", "--all"], { ...ALL, dryRun: true }],
		[["--user", ID], { ...ALL, scope: { kind: "user", userId: ID } }],
		[
			["--session", ID, "--dry-run"],
			{ ...ALL, scope: { kind: "session", sessionId: ID }, dryRun: true },
		],
		[
			["--user", ID.toUpperCase()],
			{ ...ALL, scope: { kind: "user", userId: ID } },
		],
		[
			["--session", ID.toUpperCase()],
			{ ...ALL, scope: { kind: "session", sessionId: ID } },
		],
	])("%p 는 통과한다", (args, expected) => {
		const parsed = parseRevokeSessionsArgs(args);
		expect(parsed.ok && parsed.value).toEqual(expected);
	});

	test.each([
		[[]],
		[["--yes"]],
		[["--all", "--user", ID]],
		[["--user"]],
		[["--user", "SENTINEL-VALUE"]],
		[["--session", "--dry-run"]],
		[["--all", "SENTINEL-VALUE"]],
	])("S2-6 %p 는 사용법 오류이고 넣은 값을 되풀이하지 않는다", (args) => {
		const parsed = parseRevokeSessionsArgs(args);
		expect(parsed.ok).toBe(false);
		expect(parsed.ok || parsed.error.message).not.toContain("SENTINEL");
	});
});

describe("revoke-sessions 실행", () => {
	test("S2-6 --all 은 확인이 없으면 중단한다", async () => {
		const result = await run(ALL);
		expect(result.code).toBe(1);
		expect(result.calls).toEqual([]);
		expect(result.confirms).toBe(1);
		expect(result.out).toContain("중단");
	});

	test("확인하면 폐기하고 건수·범위·traceId 를 낸다", async () => {
		const result = await run(ALL, { confirmed: true });
		expect(result.code).toBe(0);
		expect(result.calls).toEqual([
			{ scope: { kind: "all" }, dryRun: false, traceId: TRACE },
		]);
		expect(result.out).toContain("3건");
		expect(result.out).toContain("all");
		expect(result.out).toContain(TRACE);
	});

	test.each([
		["--yes", { ...ALL, yes: true }],
		["--dry-run", { ...ALL, dryRun: true }],
		["--user", { ...ALL, scope: { kind: "user", userId: ID } as const }],
	])("%s 는 확인을 부르지 않는다", async (_name, options) => {
		const result = await run(options);
		expect(result.code).toBe(0);
		expect(result.confirms).toBe(0);
		expect(result.calls).toHaveLength(1);
	});

	test("0건도 종료 0 이고 대상이 없었다고 알린다", async () => {
		const result = await run(
			{ ...ALL, yes: true },
			{ outcome: Result.ok({ count: 0 }) },
		);
		expect(result.code).toBe(0);
		expect(result.out).toContain("대상이 없었다");
	});

	test("일시 장애는 종료 1 이고 다시 실행하라고 알린다", async () => {
		const result = await run(
			{ ...ALL, yes: true },
			{ outcome: Result.err(new TransientError({ message: "SENTINEL" })) },
		);
		expect(result.code).toBe(1);
		expect(result.out).toContain("다시 실행");
		// 커밋 여부를 모르는 실패라 폐기 안 됐다고 단정하지 않는다.
		expect(result.out).not.toContain("폐기되지 않았다");
		expect(result.out).not.toContain("SENTINEL");
	});

	test("그 밖의 실패는 종료 1 이고 재실행 안내가 없다", async () => {
		const result = await run(
			{ ...ALL, yes: true },
			{ outcome: Result.err(new PermanentError({ message: "SENTINEL" })) },
		);
		expect(result.code).toBe(1);
		expect(result.out).not.toContain("다시 실행");
		expect(result.out).not.toContain("SENTINEL");
	});
});

describe("admin 명령", () => {
	async function cli(argv: string[]) {
		const out: string[] = [];
		const err: string[] = [];
		const code = await runCli(
			argv,
			createCommands(),
			(line) => out.push(line),
			(line) => err.push(line),
		);
		return { code, out, err: err.join("\n") };
	}

	test.each([
		[["admin"]],
		[["admin", "nope", "--all"]],
		[["admin", "revoke-sessions"]],
		[["admin", "revoke-sessions", "--all", "--user", ID]],
	])(
		"S2-6 범위를 주지 않았거나 둘 이상 주면 종료 코드 2 다 — %p",
		async (argv) => {
			const result = await cli(argv);
			expect(result.code).toBe(EXIT_USAGE);
			expect(result.out).toEqual([]);
			expect(result.err).toContain("사용법");
		},
	);

	test("help 목록에 admin 이 있다", async () => {
		expect((await cli(["help"])).out.join("\n")).toContain("admin");
	});

	test.each([[["help"]], [[]], [["nope"]]])(
		"안내는 운영 컨테이너에서 되는 실행 형태를 가리킨다 — %p",
		async (argv) => {
			const result = await cli(argv);
			const text = `${result.out.join("\n")}${result.err}`;
			expect(text).toContain("bun apps/worker/src/cli/main.ts");
			expect(text).not.toContain("bun run worker");
		},
	);

	test("지원하지 않는 스킴의 DATABASE_URL 은 예외 없이 설정 오류(78)로 끝난다", async () => {
		const previous = process.env.DATABASE_URL;
		process.env.DATABASE_URL = "nope://user:SENTINEL@host/db";
		try {
			const result = await cli(["admin", "revoke-sessions", "--all", "--yes"]);
			expect(result.code).toBe(78);
			expect(result.err).toContain("DATABASE_URL");
			expect(result.err).not.toContain("SENTINEL");
		} finally {
			if (previous === undefined) {
				delete process.env.DATABASE_URL;
			} else {
				process.env.DATABASE_URL = previous;
			}
		}
	});
});
