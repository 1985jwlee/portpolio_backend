import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildDbEnv } from "./verify-local/db-env.ts";
import { EXPECTED_IMAGE_IDS, imageProblems } from "./verify-local/images.ts";
import {
	collectIsolationFacts,
	type IsolationInput,
	isolationViolations,
	parseHunks,
} from "./verify-local/isolation.ts";
import {
	assertPortFree,
	copyStandaloneStatic,
	createCleanupRegistry,
	reclaimDocker,
	resetLogs,
	runChecked,
} from "./verify-local/procs.ts";
import {
	assessDockerProbe,
	finalizeStep,
	formatLogEntry,
	judgeAnonymousLogout,
	judgeBff,
	mapLiveResults,
	parseArgs,
	queryLeftover,
	renderReport,
	type StepResult,
	shouldRun,
} from "./verify-local/report.ts";
import { compareStamp } from "./verify-local/worktree.ts";

describe("parseArgs", () => {
	test("기본값 — 기준 커밋은 없다(A15: 주면 격리 검사, 안 주면 건너뜀)", () => {
		const parsed = parseArgs([]);
		expect(parsed.ok && parsed.options.baseCommit).toBeUndefined();
		expect(parsed.ok && parsed.options.outDir).toBe(".local-verify");
		const given = parseArgs(["--base-commit", "abc1234"]);
		expect(given.ok && given.options.baseCommit).toBe("abc1234");
	});

	test("--only·--skip·--fail-after 를 단계 이름으로 해석한다", () => {
		const parsed = parseArgs([
			"--only",
			"db,stack",
			"--skip",
			"stack",
			"--fail-after",
			"stack",
		]);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		expect([...(parsed.options.only ?? [])]).toEqual(["db", "stack"]);
		expect([...parsed.options.skip]).toEqual(["stack"]);
		expect(parsed.options.failAfter).toBe("stack");
	});

	test("잘못된 인자는 거부한다", () => {
		for (const argv of [
			["--only", "nope"],
			["--fail-after", "nope"],
			["--bogus"],
			["--only"],
		]) {
			expect(parseArgs(argv).ok).toBe(false);
		}
	});

	test("shouldRun — preflight·teardown 은 항상, images 는 --images 일 때만", () => {
		const base = parseArgs(["--only", "db"]);
		if (!base.ok) throw new Error("파싱 실패");
		expect(shouldRun(base.options, "preflight")).toBe(true);
		expect(shouldRun(base.options, "teardown")).toBe(true);
		expect(shouldRun(base.options, "db")).toBe(true);
		expect(shouldRun(base.options, "stack")).toBe(false);
		const withImages = parseArgs(["--images"]);
		if (!withImages.ok) throw new Error("파싱 실패");
		expect(shouldRun(withImages.options, "images")).toBe(true);
		expect(shouldRun(base.options, "images")).toBe(false);
	});
});

describe("finalizeStep / renderReport", () => {
	const header = {
		stamp: { head: "abc1234", dirty: true, fingerprint: "ff" },
		excluded: [".local-verify/"],
		generatedAt: "2026-12-18T00:00:00.000Z",
		host: "win32 bun x",
		baseCommit: "6c90be8",
	};
	const step = (over: Partial<StepResult>): StepResult => ({
		id: "l1",
		status: "통과",
		summary: "s",
		commands: [],
		...over,
	});

	test("종료 코드 0 이 아닌 명령이 있으면 실패로 확정한다", () => {
		const result = finalizeStep(
			step({ commands: [{ command: "bun run lint", exitCode: 1 }] }),
		);
		expect(result.status).toBe("실패");
	});

	test("관측용 명령의 비정상 종료는 실패로 접지 않는다", () => {
		const result = finalizeStep(
			step({
				commands: [{ command: "bun run arch", exitCode: 1, observeOnly: true }],
			}),
		);
		expect(result.status).toBe("통과");
	});

	test("불가는 사유가 필수 — 없으면 실패", () => {
		expect(finalizeStep(step({ status: "불가" })).status).toBe("실패");
		expect(
			finalizeStep(step({ status: "불가", reason: "WSL docker 없음" })).status,
		).toBe("불가");
	});

	test("dirty 이면 보고서 머리에 경고 줄이 있고 원 종료 코드가 실린다", () => {
		const text = renderReport(header, [
			step({ commands: [{ command: "bun run lint", exitCode: 0 }] }),
		]);
		expect(text).toContain("미커밋 변경 위의 결과");
		expect(text).toContain("`bun run lint` → 종료 코드 0");
		expect(
			renderReport({ ...header, stamp: { ...header.stamp, dirty: false } }, []),
		).not.toContain("미커밋");
	});
});

describe("mapLiveResults", () => {
	test("security-headers 와 session-cookie 의 Secure 없음은 로컬 비대상, 나머지는 원 판정", () => {
		const rows = mapLiveResults({
			results: [
				{ id: "nonce", ok: true, detail: "d" },
				{ id: "security-headers", ok: false, detail: "d" },
				{ id: "session-cookie", ok: false, detail: "Secure 없음" },
				{ id: "internal-blocked", ok: false, detail: "d" },
			],
		});
		expect(rows?.map((r) => r.verdict)).toEqual([
			"통과",
			"로컬 비대상",
			"로컬 비대상",
			"실패",
		]);
	});

	test("session-cookie — Secure 말고 다른 사유가 있으면 실패, 속성 충족이면 통과", () => {
		const rows = mapLiveResults({
			results: [
				{ id: "session-cookie", ok: false, detail: "Set-Cookie 없음" },
				{
					id: "session-cookie",
					ok: false,
					detail: "HttpOnly 없음; Secure 없음",
				},
				{ id: "session-cookie", ok: true, detail: "속성 전부 충족" },
			],
		});
		expect(rows?.map((r) => r.verdict)).toEqual(["실패", "실패", "통과"]);
	});

	test("계약 모양이 아니면 undefined", () => {
		expect(mapLiveResults(null)).toBeUndefined();
		expect(mapLiveResults({ results: [{ id: 1 }] })).toBeUndefined();
	});
});

describe("isolationViolations — 허용 블록 [64,70], 기준 커밋 쪽 범위", () => {
	const file = "apps/web/src/components/auth-menu.tsx";
	const input = (
		hunks: Array<{ start: number; count: number }>,
		changedPaths = [file],
	): IsolationInput => ({
		changedPaths,
		hunks: { [file]: hunks },
		protectedPaths: ["apps/api/", file],
		allowedBlocks: { [file]: { from: 64, to: 70 } },
	});

	test.each([
		[64, 7, 0], // 블록 전체
		[63, 1, 1], // 왼쪽 63 — 밖
		[70, 1, 0],
		[71, 1, 1], // 왼쪽 71 — 밖
		[70, 2, 1], // 끝이 71 로 넘침
	])("교체 hunk -%i,%i → 위반 %i건", (start, count, expected) => {
		expect(isolationViolations(input([{ start, count }])).length).toBe(
			expected,
		);
	});

	test.each([
		[63, 1],
		[64, 0],
		[69, 0],
		[70, 1],
	])("순수 삽입 a=%i → 위반 %i건", (start, expected) => {
		expect(isolationViolations(input([{ start, count: 0 }])).length).toBe(
			expected,
		);
	});

	test("보호 경로 밖 파일은 무시하고, 보호 경로 안 다른 파일은 위반", () => {
		expect(isolationViolations(input([], ["README.md"]))).toEqual([]);
		expect(isolationViolations(input([], ["apps/api/src/x.ts"])).length).toBe(
			1,
		);
	});

	test("parseHunks — 개수 생략은 1, 0 은 순수 삽입", () => {
		expect(
			parseHunks("@@ -67,0 +68,3 @@\n@@ -10 +10 @@\n@@ -5,2 +5,2 @@"),
		).toEqual([
			{ start: 67, count: 0 },
			{ start: 10, count: 1 },
			{ start: 5, count: 2 },
		]);
	});
});

describe("compareStamp", () => {
	const a = { head: "aaa", dirty: false, fingerprint: "1" };
	test("같음·HEAD 다름·지문 다름", () => {
		expect(compareStamp(a, { ...a })).toBe("신선");
		expect(compareStamp(a, { ...a, head: "bbb" })).toBe("낡음(HEAD 다름)");
		expect(compareStamp(a, { ...a, fingerprint: "2" })).toBe(
			"낡음(작업 트리 다름)",
		);
	});
});

describe("buildDbEnv", () => {
	const parent = {
		DATABASE_URL_API: "postgres://api_user:sekrit@localhost:55432/pf",
		DATABASE_URL_GATEWAY: "postgres://gw:sekrit@localhost:55432/pf",
		DATABASE_URL_WORKER: "postgres://wk:sekrit@localhost:55432/pf",
		DATABASE_URL_MIGRATOR: "postgres://mg:sekrit@localhost:55432/pf",
	};

	test("호스트·포트만 바뀌고 사용자·DB 이름은 유지된다", () => {
		const built = buildDbEnv(parent);
		expect(built.ok).toBe(true);
		if (!built.ok) return;
		const url = new URL(built.env.DATABASE_URL_API ?? "");
		expect([url.hostname, url.port, url.username, url.pathname]).toEqual([
			"127.0.0.1",
			"55434",
			"api_user",
			"/pf",
		]);
	});

	test("키가 없으면 키 이름만 돌려주고 값은 어디에도 없다", () => {
		const { DATABASE_URL_WORKER: _omit, ...rest } = parent;
		const built = buildDbEnv(rest);
		expect(built.ok).toBe(false);
		if (built.ok) return;
		expect(built.badKeys).toEqual(["DATABASE_URL_WORKER"]);
		expect(JSON.stringify(built)).not.toContain("sekrit");
	});
});

describe("정리 등록부", () => {
	test("finally 와 신호가 둘 다 불러도 정리 함수는 한 번만 돈다", async () => {
		const registry = createCleanupRegistry();
		let calls = 0;
		registry.add("하나", async () => {
			calls += 1;
		});
		await Promise.all([registry.run(), registry.run()]);
		await registry.run();
		expect(calls).toBe(1);
	});

	test("한 함수의 실패가 나머지를 막지 않고 실패 이름이 돌아온다, 나중 등록이 먼저 돈다", async () => {
		const registry = createCleanupRegistry();
		const order: string[] = [];
		registry.add("첫째", async () => {
			order.push("첫째");
		});
		registry.add("둘째", async () => {
			throw new Error("x");
		});
		expect(await registry.run()).toEqual(["둘째"]);
		expect(order).toEqual(["첫째"]);
	});
});

describe("imageProblems", () => {
	const all = EXPECTED_IMAGE_IDS.map((id) => ({ id, ok: true, detail: "" }));

	test("기대한 결과가 전부 있고 통과면 문제 없음", () => {
		expect(imageProblems(all)).toEqual([]);
	});

	test("스크립트가 중간에 죽어 줄이 모자라면 통과로 접지 않는다", () => {
		const partial = all.slice(0, 1);
		expect(imageProblems(partial).length).toBe(EXPECTED_IMAGE_IDS.length - 1);
	});

	test("실패 줄은 문제로 센다", () => {
		const bad = all.map((r) => (r.id === "web-stop" ? { ...r, ok: false } : r));
		expect(imageProblems(bad)).toEqual(["web-stop 실패"]);
	});
});

describe("보고서 — 기준 커밋 없음", () => {
	test("기준이 없으면 머리에 건너뜀을 밝힌다", () => {
		const text = renderReport(
			{
				stamp: { head: "abc1234", dirty: false, fingerprint: "ff" },
				excluded: [],
				generatedAt: "2026-12-19T00:00:00.000Z",
				host: "h",
				baseCommit: undefined,
			},
			[],
		);
		expect(text).toContain("isolation 은 건너뜀");
	});
});

describe("formatLogEntry — 비밀 출력", () => {
	const result = { stdout: "SENTINEL-secret\n", stderr: "", exitCode: 0 };

	test("redact 이면 stdout 이 로그에 없고 명령·종료 코드는 남는다", () => {
		const text = formatLogEntry(["bun", "-e", "x"], result, true);
		expect(text).not.toContain("SENTINEL");
		expect(text).toContain("$ bun -e x");
		expect(text).toContain("[종료 0]");
	});

	test("redact 가 아니면 stdout 이 그대로 남는다", () => {
		expect(formatLogEntry(["bun"], result)).toContain("SENTINEL-secret");
	});
});

describe("procs 보조 함수", () => {
	const scratch = async () => mkdtemp(join(tmpdir(), "verify-local-test-"));

	test("resetLogs — 이전 로그는 지우고 logs 밖의 state.json 은 둔다", async () => {
		const dir = await scratch();
		try {
			await mkdir(join(dir, "logs"), { recursive: true });
			await writeFile(join(dir, "logs", "db.log"), "old");
			await writeFile(join(dir, "state.json"), "{}");
			await resetLogs(dir);
			expect(await readdir(join(dir, "logs"))).toEqual([]);
			expect(await Bun.file(join(dir, "state.json")).exists()).toBe(true);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	test("runChecked — 0 아닌 종료는 던지고, 허용한 종료·오류 출력은 넘긴다", async () => {
		const bun = process.execPath;
		await runChecked([bun, "-e", "process.exit(0)"]);
		await expect(runChecked([bun, "-e", "process.exit(3)"])).rejects.toThrow(
			"종료 3",
		);
		await runChecked([bun, "-e", "process.exit(128)"], { okExit: [128] });
		await runChecked(
			[bun, "-e", "console.error('No such image: x'); process.exit(1)"],
			{ okStderr: /No such image/i },
		);
	});

	test("정리 등록부 — 0 아닌 종료를 던지는 정리 함수는 실패 이름으로 돌아온다", async () => {
		const registry = createCleanupRegistry();
		registry.add("down -v", () =>
			runChecked([process.execPath, "-e", "process.exit(1)"]),
		);
		expect(await registry.run()).toEqual(["down -v"]);
	});

	test("assertPortFree — 열린 포트면 던진다", async () => {
		const server = Bun.listen({
			hostname: "127.0.0.1",
			port: 0,
			socket: { data() {} },
		});
		try {
			await expect(assertPortFree("127.0.0.1", server.port)).rejects.toThrow(
				"이미 사용 중",
			);
		} finally {
			server.stop(true);
		}
		await assertPortFree("127.0.0.1", server.port);
	});

	test("copyStandaloneStatic — 원본이 있으면 복사하고, 없으면 build 먼저라고 던진다", async () => {
		const dir = await scratch();
		try {
			await expect(copyStandaloneStatic(dir)).rejects.toThrow("build");
			await mkdir(join(dir, ".next/static/chunks"), { recursive: true });
			await writeFile(join(dir, ".next/static/chunks/a.js"), "1");
			await mkdir(join(dir, ".next/standalone/apps/web/.next/static"), {
				recursive: true,
			});
			await writeFile(
				join(dir, ".next/standalone/apps/web/.next/static/stale.js"),
				"0",
			);
			await copyStandaloneStatic(dir);
			const target = join(dir, ".next/standalone/apps/web/.next/static");
			expect(await Bun.file(join(target, "chunks/a.js")).text()).toBe("1");
			expect(await Bun.file(join(target, "stale.js")).exists()).toBe(false);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

describe("collectIsolationFacts — 임시 저장소", () => {
	const git = async (cwd: string, ...args: string[]) => {
		const proc = Bun.spawn(
			["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args],
			{
				cwd,
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		const out = await new Response(proc.stdout).text();
		if ((await proc.exited) !== 0)
			throw new Error(`git ${args.join(" ")} 실패`);
		return out.trim();
	};

	test("보호 원본을 staged rename 으로 밖에 옮겨도 원본 경로가 변경 목록에 든다", async () => {
		const dir = await mkdtemp(join(tmpdir(), "verify-local-iso-"));
		try {
			await git(dir, "init", "-q");
			await mkdir(join(dir, "apps/api/src"), { recursive: true });
			await mkdir(join(dir, "apps/web"), { recursive: true });
			const body = Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join("");
			await writeFile(join(dir, "apps/api/src/x.ts"), body);
			await git(dir, "add", "-A");
			await git(dir, "commit", "-q", "-m", "base");
			const base = await git(dir, "rev-parse", "HEAD");
			await git(dir, "mv", "apps/api/src/x.ts", "apps/web/x.ts");
			const facts = await collectIsolationFacts(base, ["apps/api/"], {}, dir);
			expect(facts.input.changedPaths).toContain("apps/api/src/x.ts");
			expect(isolationViolations(facts.input).length).toBe(1);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

describe("assessDockerProbe — BUGFINDER-4", () => {
	const probe = (exitCode: number) => ({
		command: "wsl docker version",
		exitCode,
		stdout: "",
	});

	test("프로브가 실패해도 preflight 는 통과하고 dockerOk 만 false 다", () => {
		const { dockerOk, record } = assessDockerProbe(probe(1));
		expect(dockerOk).toBe(false);
		const step = finalizeStep({
			id: "preflight",
			status: "통과",
			summary: "s",
			commands: record === undefined ? [] : [record],
		});
		expect(step.status).toBe("통과");
	});

	test("프로브가 성공하면 dockerOk, 실행 못 했으면(wsl 없음) 기록 없이 false", () => {
		expect(assessDockerProbe(probe(0)).dockerOk).toBe(true);
		expect(assessDockerProbe(undefined)).toEqual({
			dockerOk: false,
			record: undefined,
		});
	});
});

describe("queryLeftover — BUGFINDER-2·REVIEW-4", () => {
	test("조회 실패는 비어 있음이 아니라 잔존이다", () => {
		expect(queryLeftover({ exitCode: 1, stdout: "" })).toEqual({
			label: "조회 실패",
			left: true,
		});
	});

	test("성공이면 출력 유무로 가른다", () => {
		expect(queryLeftover({ exitCode: 0, stdout: "\n" }).left).toBe(false);
		expect(queryLeftover({ exitCode: 0, stdout: "abc\n" })).toEqual({
			label: "남아 있음",
			left: true,
		});
	});
});

describe("judgeAnonymousLogout — REVIEW-3(A18)", () => {
	test("200 이 아니면 live 실패로 접는다", () => {
		expect(judgeAnonymousLogout(200).failed).toBe(false);
		for (const status of [401, 403, 500])
			expect(judgeAnonymousLogout(status).failed).toBe(true);
	});
});

describe("judgeBff — web 포트 직접 호출", () => {
	const good = {
		me: {
			status: 200,
			contentType: "application/json",
			setCookie: ["sid=a; Path=/"],
		},
		login: { status: 302, location: "https://github.com/login" },
		sameOriginLogout: 200,
		otherOriginLogout: 403,
		headerNames: [
			{
				path: "/api/me",
				api: ["content-type", "x-trace-id", "date", "content-length"],
				web: ["content-type", "x-trace-id", "vary"],
			},
		],
	};

	test("기대대로면 통과 — 연결별 헤더와 web 이 더한 헤더는 보지 않는다", () => {
		expect(judgeBff(good).failed).toBe(false);
	});

	test("api 에만 있는 헤더가 있으면 이름을 대고 실패", () => {
		const judged = judgeBff({
			...good,
			headerNames: [
				{ path: "/api/me", api: ["x-trace-id"], web: ["content-type"] },
			],
		});
		expect(judged.failed).toBe(true);
		expect(judged.lines.join("\n")).toContain("빠짐 x-trace-id");
	});

	test.each([
		{ me: { ...good.me, setCookie: [] } },
		{ me: { ...good.me, contentType: "text/plain" } },
		{ login: { status: 302, location: null } },
		{ sameOriginLogout: 403 },
		{ otherOriginLogout: 200 },
	])("어긋난 관측 %o 은 실패", (change) => {
		expect(judgeBff({ ...good, ...change }).failed).toBe(true);
	});
});

describe("reclaimDocker — BUGFINDER-3", () => {
	const bun = process.execPath;
	const exit = (code: number, err = "") => [
		bun,
		"-e",
		`console.error(${JSON.stringify(err)}); process.exit(${code})`,
	];
	const withState = async (
		run: (statePath: string) => Promise<void>,
	): Promise<void> => {
		const dir = await mkdtemp(join(tmpdir(), "verify-local-reclaim-"));
		try {
			const statePath = join(dir, "state.json");
			await writeFile(
				statePath,
				JSON.stringify({
					processes: [],
					composeProject: "pf",
					containers: ["c1"],
				}),
			);
			await run(statePath);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	};
	const previous = {
		processes: [],
		composeProject: "pf",
		containers: ["c1"],
	};

	test("down -v 가 실패하면 던지고 state.json 을 남긴다", async () => {
		await withState(async (statePath) => {
			await expect(
				reclaimDocker(previous, statePath, {
					down: exit(1),
					remove: () => exit(0),
				}),
			).rejects.toThrow("종료 1");
			expect(await Bun.file(statePath).exists()).toBe(true);
		});
	});

	test("docker rm 실패는 던지고 state 를 남기지만 No such container 는 정상이다", async () => {
		await withState(async (statePath) => {
			await expect(
				reclaimDocker(previous, statePath, {
					down: exit(0),
					remove: () => exit(1, "boom"),
				}),
			).rejects.toThrow("종료 1");
			expect(await Bun.file(statePath).exists()).toBe(true);
			await reclaimDocker(previous, statePath, {
				down: exit(0),
				remove: () => exit(1, "Error: No such container: c1"),
			});
			expect(await Bun.file(statePath).exists()).toBe(false);
		});
	});
});
