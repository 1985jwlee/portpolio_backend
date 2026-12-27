// verify-local — 한 명령으로 로컬 실기 검증을 돌려 `.local-verify/report.md` 를 남긴다.
// 사용: `bun run verify:local [--only a,b] [--skip a] [--images] [--hold] [--check-fresh] [--fail-after <단계>] [--base-commit <sha>] [--out <dir>]`
// 단계: preflight → isolation → l1 → l2 → db → stack → live → browser → (images) → teardown. 전 단계가 같은 정리 함수를 한 번 탄다.
// 일회용 Postgres(WSL docker, 프로젝트 pf-localverify, 호스트 55434)만 올리고 지운다. 사람의 dev DB 는 건드리지 않는다.

import { stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { runBrowserChecks } from "./verify-local/browser.ts";
import { buildDbEnv, LOCALVERIFY_DB_PORT } from "./verify-local/db-env.ts";
import {
	IMAGES_SCRIPT,
	imageProblems,
	parseImageResults,
} from "./verify-local/images.ts";
import {
	collectIsolationFacts,
	isolationViolations,
} from "./verify-local/isolation.ts";
import {
	type CleanupRegistry,
	copyStandaloneStatic,
	createCleanupRegistry,
	createTracker,
	deleteState,
	isRecordedProcess,
	killTree,
	portOpen,
	readState,
	reclaimDocker,
	resetLogs,
	runChecked,
	runCommand,
	type Tracker,
	waitForOk,
} from "./verify-local/procs.ts";
import {
	assessDockerProbe,
	type BffObservation,
	type CommandRecord,
	finalizeStep,
	formatLogEntry,
	judgeAnonymousLogout,
	judgeBff,
	mapLiveResults,
	type Options,
	parseArgs,
	queryLeftover,
	renderReport,
	type StepId,
	type StepResult,
	shouldRun,
} from "./verify-local/report.ts";
import {
	compareStamp,
	type Stamp,
	worktreeStamp,
} from "./verify-local/worktree.ts";

const PROJECT = "pf-localverify";
const ROOT = process.cwd();
const PORTS = { proxy: 8080, web: 3000, api: 3001, worker: 3003 } as const;
/** 지문에서 뺀다 — 이 도구가 쓰는 산출물과 런 기록은 코드가 아니다. */
const EXCLUDE = [
	".local-verify/",
	".pipeline-dev/",
	".claude/kb/",
	"graphify-out/",
	"ops-logs/",
	"docs/portfolio/screenshots/",
];
/** 로그인 경로 보호(A9). 변경 0 이어야 하고 auth-menu.tsx 만 예외 블록이 있다(기준 6c90be8 쪽 줄 64-70 — 다른 기준 커밋에서는 줄 번호가 맞지 않을 수 있다). */
const PROTECTED = [
	"apps/api/",
	"modules/",
	"packages/",
	"apps/web/src/lib/",
	"apps/web/src/app/",
	"apps/web/src/hooks/",
	"apps/web/src/server/",
	"apps/web/src/proxy.ts",
	"apps/web/next.config.ts",
	"apps/web/package.json",
	"infra/",
	".env.example",
	"apps/web/src/components/auth-menu.tsx",
];
const ALLOWED_BLOCKS = {
	"apps/web/src/components/auth-menu.tsx": { from: 64, to: 70 },
} as const;
const COMPOSE_FILES = [
	"-f",
	"infra/compose/compose.yaml",
	"-f",
	"infra/compose/compose.dev.yaml",
	"-f",
	"scripts/verify-local/compose.localverify.yaml",
];

type Executed = CommandRecord & {
	readonly stdout: string;
	readonly stderr: string;
};

type Ctx = {
	readonly options: Options;
	readonly outDir: string;
	readonly statePath: string;
	readonly registry: CleanupRegistry;
	readonly tracker: Tracker;
	stamp: Stamp;
	dockerOk: boolean;
	edgeOk: boolean;
	dbEnv: Record<string, string> | undefined;
	stackReady: boolean;
};

const wsl = (...args: string[]): string[] => [
	"wsl",
	"--cd",
	ROOT,
	"--",
	...args,
];
const composeArgs = (...tail: string[]): string[] =>
	wsl(
		"docker",
		"compose",
		"-p",
		PROJECT,
		"--env-file",
		".env.dev",
		...COMPOSE_FILES,
		...tail,
	);

/**
 * 명령을 실행하고 출력 전체를 `logs/<단계>.log` 에 붙인다. 값(비밀)은 명령 인자에 싣지 않는다.
 * `redactOutput` 이면 출력이 비밀(.env.dev 값)이라 로그에 표식만 남긴다 — 호출자는 반환값의 stdout 만 쓴다.
 */
async function exec(
	ctx: Ctx,
	step: StepId,
	argv: readonly string[],
	options: {
		readonly env?: Record<string, string | undefined>;
		readonly cwd?: string;
		readonly observeOnly?: boolean;
		readonly redactOutput?: boolean;
	} = {},
): Promise<Executed> {
	const result = await runCommand(argv, {
		env: options.env ?? process.env,
		cwd: options.cwd ?? ROOT,
	});
	const logPath = join(ctx.outDir, "logs", `${step}.log`);
	const previous = (await Bun.file(logPath).exists())
		? await Bun.file(logPath).text()
		: "";
	await Bun.write(
		logPath,
		`${previous}${formatLogEntry(argv, result, options.redactOutput === true)}`,
	);
	return {
		command: argv.join(" "),
		exitCode: result.exitCode,
		stdout: result.stdout,
		stderr: result.stderr,
		...(options.observeOnly === true ? { observeOnly: true } : {}),
	};
}

const strip = ({
	stdout: _stdout,
	...record
}: CommandRecord & { readonly stdout: string }): CommandRecord => record;

function childEnv(
	ctx: Ctx,
	extra: Record<string, string> = {},
): Record<string, string | undefined> {
	return { ...process.env, ...ctx.dbEnv, ...extra };
}

// ── 단계 ──────────────────────────────────────────────────────

async function portOwner(port: number): Promise<string> {
	const script = `(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 | ForEach-Object { (Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).ProcessName })`;
	const result = await runCommand([
		"powershell",
		"-NoProfile",
		"-Command",
		script,
	]);
	return result.stdout.trim() || "알 수 없음";
}

/** 이전 실행이 남긴 것을 기록된 것만 회수한다. 회수한 개수를 돌려준다. */
async function reclaim(ctx: Ctx): Promise<string[]> {
	const lines: string[] = [];
	const previous = await readState(ctx.statePath);
	if (previous === undefined) return lines;
	let killed = 0;
	for (const tracked of previous.processes) {
		if (await isRecordedProcess(tracked)) {
			await killTree(tracked.pid);
			killed += 1;
		}
	}
	lines.push(`이전 실행 잔여 회수: 프로세스 ${killed}개 종료`);
	lines.push(
		...(await reclaimDocker(previous, ctx.statePath, {
			down: composeArgs("down", "-v", "--remove-orphans"),
			remove: (name) => wsl("docker", "rm", "-f", name),
		})),
	);
	return lines;
}

async function stepPreflight(ctx: Ctx): Promise<StepResult> {
	const lines = await reclaim(ctx);
	const commands: CommandRecord[] = [];
	const problems: string[] = [];
	const bunVersion = await exec(ctx, "preflight", ["bun", "--version"]);
	commands.push(strip(bunVersion));
	const pkg: unknown = await Bun.file("package.json").json();
	const wanted =
		typeof pkg === "object" && pkg !== null
			? (pkg as { packageManager?: unknown }).packageManager
			: undefined;
	lines.push(
		`R-19: bun ${bunVersion.stdout.trim()} 대 packageManager ${typeof wanted === "string" ? wanted : "없음"}`,
	);

	// wsl 실행 파일이 없으면 spawn 이 던진다 — 그것도 "docker 없음"이다.
	const docker = await exec(
		ctx,
		"preflight",
		wsl("docker", "version", "--format", "{{.Server.Version}}"),
	).catch(() => undefined);
	const probe = assessDockerProbe(docker);
	if (probe.record !== undefined) commands.push(probe.record);
	ctx.dockerOk = probe.dockerOk;
	lines.push(
		ctx.dockerOk
			? `WSL docker ${docker?.stdout.trim()}`
			: "WSL docker 사용 불가",
	);

	const edgePaths = [
		"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
		"C:/Program Files/Microsoft/Edge/Application/msedge.exe",
	];
	ctx.edgeOk = (
		await Promise.all(edgePaths.map((p) => Bun.file(p).exists()))
	).some(Boolean);
	lines.push(ctx.edgeOk ? "Edge 있음" : "Edge 없음");

	lines.push(
		(await Bun.file(".env.dev").exists())
			? ".env.dev 있음(키 이름만 확인, 값은 읽지 않는다)"
			: ".env.dev 없음",
	);
	if (!(await Bun.file(".env.dev").exists())) problems.push(".env.dev 없음");

	for (const [name, port] of Object.entries(PORTS)) {
		if (await portOpen("127.0.0.1", port))
			problems.push(`포트 ${port}(${name}) 점유 — ${await portOwner(port)}`);
	}
	if (await portOpen("127.0.0.1", LOCALVERIFY_DB_PORT))
		problems.push(`포트 ${LOCALVERIFY_DB_PORT}(일회용 DB) 점유`);

	ctx.stamp = await worktreeStamp(EXCLUDE);
	lines.push(
		`HEAD ${ctx.stamp.head}, dirty ${ctx.stamp.dirty ? "예" : "아니오"}, 지문 ${ctx.stamp.fingerprint.slice(0, 12)}…`,
	);
	return {
		id: "preflight",
		status: problems.length === 0 ? "통과" : "실패",
		summary:
			problems.length === 0 ? "도구·포트·.env.dev 확인" : problems.join("; "),
		commands,
		lines,
	};
}

async function stepIsolation(ctx: Ctx): Promise<StepResult> {
	const base = ctx.options.baseCommit;
	if (base === undefined)
		return {
			id: "isolation",
			status: "건너뜀",
			summary:
				"기준 커밋 미지정 — 격리 검사를 돌리지 않았다(--base-commit <sha> 로 준다)",
			commands: [],
		};
	const facts = await collectIsolationFacts(base, PROTECTED, ALLOWED_BLOCKS);
	const violations = isolationViolations(facts.input);
	const lines = [
		`기준 ${base} 는 HEAD 의 조상: ${facts.baseIsAncestor ? "예" : "아니오"}`,
		`기준 대비 순 변경 ${facts.input.changedPaths.length}개 중 보호 경로 위반 ${violations.length}개`,
		...violations.map((v) => `위반: ${v}`),
		`git log ${base}..HEAD -- <보호 경로>: ${facts.protectedLog === "" ? "(없음)" : facts.protectedLog.replaceAll("\n", " / ")}`,
	];
	const ok = facts.baseIsAncestor && violations.length === 0;
	return {
		id: "isolation",
		status: ok ? "통과" : "실패",
		summary: ok
			? "보호 경로 변경 없음(허용 블록 안 변경만)"
			: "격리 위반 또는 기준 커밋 이상",
		commands: [],
		lines,
	};
}

/**
 * swc 바인딩 우회용 안전 폴더(docs/design/02-dev-environment.md §3). 이미 설정된 변수를 먼저 쓰고,
 * 없으면 저장소 옆의 `.swc-native-cache` 를 찾는다. 권한(ACE)이 맞아야 하므로 이 도구가 새로 만들지 않는다.
 */
async function findSwcCache(): Promise<string | undefined> {
	const fromEnv = process.env.SWC_NATIVE_BINDING_CACHE;
	if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
	const sibling = resolve(ROOT, "..", ".swc-native-cache");
	const found = await stat(sibling).then(
		(s) => s.isDirectory(),
		() => false,
	);
	return found ? sibling : undefined;
}

async function stepL1(ctx: Ctx): Promise<StepResult> {
	const cache = await findSwcCache();
	const { SWC_NATIVE_BINDING_CACHE: _unset, ...withoutCache } = process.env;
	const commands = [
		strip(await exec(ctx, "l1", ["bun", "run", "typecheck"])),
		strip(await exec(ctx, "l1", ["bun", "run", "lint"])),
		// 우회 폴더가 있으면 변수 없는 실행은 관측용이고 판정은 변수 있는 실행이다. 없으면 이 실행이 판정이다.
		strip(
			await exec(ctx, "l1", ["bun", "run", "arch"], {
				env: withoutCache,
				observeOnly: cache !== undefined,
			}),
		),
		...(cache === undefined
			? []
			: [
					strip(
						await exec(ctx, "l1", ["bun", "run", "arch"], {
							env: { ...process.env, SWC_NATIVE_BINDING_CACHE: cache },
						}),
					),
				]),
	];
	return {
		id: "l1",
		status: "통과",
		summary: "typecheck·lint·arch(R-16 우회 변수 유무 각각)",
		commands,
		lines: [
			cache === undefined
				? "swc 우회 폴더 없음 — arch 는 변수 없이 한 번만 돌렸다(R-16)"
				: "arch 첫 줄은 SWC_NATIVE_BINDING_CACHE 없이(관측용), 둘째는 있이 — 판정은 둘째",
		],
	};
}

const COUNT = (text: string, word: string): string =>
	new RegExp(`(\\d+) ${word}`).exec(text)?.[1] ?? "?";

async function stepL2(ctx: Ctx): Promise<StepResult> {
	const cache = await findSwcCache();
	const test = await exec(ctx, "l2", ["bun", "test"], {
		env:
			cache === undefined
				? process.env
				: { ...process.env, SWC_NATIVE_BINDING_CACHE: cache },
	});
	const audit = await exec(
		ctx,
		"l2",
		["bun", "audit", "--audit-level=high", "--prod"],
		{ observeOnly: true },
	);
	return {
		id: "l2",
		status: "통과",
		summary: `루트 bun test ${COUNT(test.stderr + test.stdout, "pass")} pass · ${COUNT(test.stderr + test.stdout, "fail")} fail`,
		commands: [strip(test), strip(audit)],
		lines: [`bun audit(관측) 종료 코드 ${audit.exitCode} — 17-9`],
	};
}

async function stepDb(ctx: Ctx): Promise<StepResult> {
	if (!ctx.dockerOk)
		return {
			id: "db",
			status: "불가",
			summary: "WSL docker 없음",
			reason: "preflight 에서 WSL docker 를 쓸 수 없었다",
			commands: [],
		};
	const source = await exec(
		ctx,
		"db",
		[
			"bun",
			"--env-file=.env.dev",
			"-e",
			"console.log(JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('DATABASE_URL_')))))",
		],
		{ redactOutput: true },
	);
	let parent: Record<string, string> = {};
	try {
		parent = JSON.parse(source.stdout) as Record<string, string>;
	} catch {
		return {
			id: "db",
			status: "실패",
			summary: ".env.dev 에서 DATABASE_URL_* 를 읽지 못했다",
			commands: [],
		};
	}
	const built = buildDbEnv(parent);
	if (!built.ok)
		return {
			id: "db",
			status: "실패",
			summary: `다음 키가 없거나 주소가 아니다: ${built.badKeys.join(", ")}`,
			commands: [],
		};
	ctx.dbEnv = built.env;

	// WSL 은 세션이 없으면 잠시 뒤 VM 이 멈추고 컨테이너와 Windows→WSL 포트 전달이 함께 사라진다.
	// 검증 내내 세션 하나를 붙들어 둔다(정리 등록부는 나중 등록이 먼저 돌아 down -v 뒤에 이것이 끝난다).
	await ctx.tracker.spawn({
		name: "wsl-keepalive",
		image: "wsl",
		argv: wsl("sleep", "infinity"),
		env: process.env,
		cwd: ROOT,
		logPath: join(ctx.outDir, "logs", "wsl-keepalive.log"),
	});
	await ctx.tracker.update({ composeProject: PROJECT });
	ctx.registry.add("일회용 DB down -v", () =>
		runChecked(composeArgs("down", "-v", "--remove-orphans")),
	);
	const up = await exec(
		ctx,
		"db",
		composeArgs("up", "-d", "--wait", "postgres"),
	);
	let reachable = false;
	for (let i = 0; i < 20 && !reachable; i += 1) {
		reachable = await portOpen("127.0.0.1", LOCALVERIFY_DB_PORT);
		if (!reachable) await Bun.sleep(1000);
	}
	if (up.exitCode !== 0 || !reachable) {
		return {
			id: "db",
			status: "실패",
			summary: `일회용 DB 기동 실패(compose 종료 ${up.exitCode}, 55434 ${reachable ? "열림" : "닫힘"})`,
			commands: [strip(up)],
		};
	}
	const migrate = await exec(ctx, "db", ["bun", "run", "db:migrate"], {
		env: childEnv(ctx),
	});
	return {
		id: "db",
		status: "통과",
		summary: "일회용 Postgres 기동·55434 도달·마이그레이션",
		commands: [strip(up), strip(migrate)],
		lines: [`포트 ${LOCALVERIFY_DB_PORT} 는 Windows 에서 127.0.0.1 로 닿는다`],
	};
}

async function stepStack(ctx: Ctx): Promise<StepResult> {
	if (ctx.dbEnv === undefined)
		return {
			id: "stack",
			status: "불가",
			summary: "db 단계가 먼저 필요",
			reason: "일회용 DB 주소가 만들어지지 않았다(db 단계 불가·미실행)",
			commands: [],
		};
	const commands: CommandRecord[] = [];
	const build = await exec(ctx, "stack", ["bun", "run", "build"], {
		cwd: join(ROOT, "apps/web"),
	});
	commands.push(strip(build));
	if (build.exitCode !== 0)
		return { id: "stack", status: "실패", summary: "웹 빌드 실패", commands };
	// 정적 파일은 standalone 이 복사해 주지 않는다(KB #128).
	await copyStandaloneStatic(join(ROOT, "apps/web"));

	const bun = process.execPath;
	const runAs = (role: string, entry: string) => [
		bun,
		"--env-file=.env.dev",
		"scripts/run-as.ts",
		role,
		entry,
	];
	const spawn = (
		name: string,
		argv: string[],
		env: Record<string, string | undefined>,
		cwd: string,
	) =>
		ctx.tracker.spawn({
			name,
			argv,
			env,
			cwd,
			logPath: join(ctx.outDir, "logs", `stack-${name}.log`),
		});
	await spawn("api", runAs("API", "apps/api/src/main.ts"), childEnv(ctx), ROOT);
	await spawn(
		"worker",
		runAs("WORKER", "apps/worker/src/main.ts"),
		childEnv(ctx),
		ROOT,
	);
	await spawn(
		"web",
		[bun, ".next/standalone/apps/web/server.js"],
		childEnv(ctx, {
			PORT: String(PORTS.web),
			HOSTNAME: "127.0.0.1",
			API_INTERNAL_URL: `http://127.0.0.1:${PORTS.api}`,
		}),
		join(ROOT, "apps/web"),
	);
	await spawn("proxy", [bun, "scripts/dev-proxy.ts"], childEnv(ctx), ROOT);

	const checks = await Promise.all([
		waitForOk(`http://127.0.0.1:${PORTS.api}/readyz`, 30_000).then((r) => ({
			name: "api /readyz",
			...r,
		})),
		waitForOk(`http://127.0.0.1:${PORTS.worker}/healthz`, 30_000).then((r) => ({
			name: "worker /healthz",
			...r,
		})),
		waitForOk(`http://127.0.0.1:${PORTS.web}/healthz`, 30_000).then((r) => ({
			name: "web /healthz",
			...r,
		})),
		waitForOk(`http://127.0.0.1:${PORTS.proxy}/ko`, 30_000).then((r) => ({
			name: "proxy /ko",
			...r,
		})),
	]);
	const lines = checks.map(
		(c) => `${c.name}: ${c.ok ? "200" : `준비 안 됨(${c.last})`}`,
	);
	ctx.stackReady = checks.every((c) => c.ok);
	return {
		id: "stack",
		status: ctx.stackReady ? "통과" : "실패",
		summary: ctx.stackReady
			? "api·worker·web·proxy 준비"
			: "준비되지 않은 프로세스가 있다(logs/stack-*.log)",
		commands,
		lines,
	};
}

// 로컬 proxy 는 `/api` 를 api 로 바로 보낸다 — BFF 는 web 포트로 직접 불러야 지난다.
async function observeBff(publicOrigin: string): Promise<BffObservation> {
	const api = `http://127.0.0.1:${PORTS.api}`;
	const web = `http://127.0.0.1:${PORTS.web}`;
	const get = (url: string) => fetch(url, { redirect: "manual" });
	const logout = (origin: string) =>
		fetch(`${web}/api/auth/logout`, {
			method: "POST",
			headers: { "content-type": "application/json", origin },
			body: "{}",
			redirect: "manual",
		});
	const paths = ["/api/me", "/api/auth/github"] as const;
	const [me, login] = await Promise.all(
		paths.map((path) => get(`${web}${path}`)),
	);
	const headerNames = await Promise.all(
		paths.map(async (path, index) => ({
			path,
			api: [...(await get(`${api}${path}`)).headers.keys()],
			web: [...((index === 0 ? me : login)?.headers.keys() ?? [])],
		})),
	);
	return {
		me: {
			status: me?.status ?? 0,
			contentType: me?.headers.get("content-type") ?? null,
			setCookie: me?.headers.getSetCookie() ?? [],
		},
		login: {
			status: login?.status ?? 0,
			location: login?.headers.get("location") ?? null,
		},
		sameOriginLogout: (await logout(publicOrigin)).status,
		otherOriginLogout: (await logout("http://evil.example")).status,
		headerNames,
	};
}

async function stepLive(ctx: Ctx): Promise<StepResult> {
	if (!ctx.stackReady)
		return {
			id: "live",
			status: "불가",
			summary: "스택이 준비되지 않았다",
			reason: "stack 단계가 통과하지 않았다",
			commands: [],
		};
	const base = `http://localhost:${PORTS.proxy}`;
	const live = await exec(
		ctx,
		"live",
		["bun", "scripts/live-check.ts", base, "--cookie-name", "sid"],
		{ observeOnly: true },
	);
	const lines: string[] = [];
	let failed = false;
	let parsed: unknown;
	try {
		parsed = JSON.parse(live.stdout);
	} catch {
		parsed = undefined;
	}
	const rows = mapLiveResults(parsed);
	if (rows === undefined) {
		failed = true;
		lines.push("live-check 출력이 JSON 계약 모양이 아니다");
	} else {
		for (const r of rows) {
			lines.push(`live-check ${r.id}: ${r.verdict} — ${r.detail}`);
			if (r.verdict === "실패") failed = true;
		}
	}
	const start = await fetch(`${base}/api/auth/github`, { redirect: "manual" });
	const location = start.headers.get("location");
	const target = location === null ? undefined : URL.parse(location);
	const redirectUri = target?.searchParams.get("redirect_uri");
	const startOk =
		start.status === 302 &&
		target?.hostname === "github.com" &&
		redirectUri === `${base}/api/auth/github/callback`;
	lines.push(
		`GET /api/auth/github: ${start.status}, Location 호스트 ${target?.hostname ?? "없음"}, redirect_uri ${redirectUri === `${base}/api/auth/github/callback` ? "일치" : "불일치"}`,
	);
	if (!startOk) failed = true;
	// 쿠키 없는 로그아웃은 200 `{}` 이다(identity-routes.ts handleLogout — optional 가드라 401 을 내지 않는다, 03-api-contract §1).
	// 계약이 확정됐으므로(A14) 200 이 아니면 live 단계를 실패로 접는다(A18).
	const logout = await fetch(`${base}/api/auth/logout`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: base },
		body: "{}",
		redirect: "manual",
	});
	const logoutRow = judgeAnonymousLogout(logout.status);
	lines.push(logoutRow.line);
	if (logoutRow.failed) failed = true;
	const bff = judgeBff(await observeBff(base));
	lines.push(...bff.lines);
	if (bff.failed) failed = true;
	return {
		id: "live",
		status: failed ? "실패" : "통과",
		summary: failed
			? "live 판정 중 실패가 있다"
			: "live-check·로그인 시작 302·로그아웃·BFF 직접 호출 관측",
		commands: [strip(live)],
		lines,
	};
}

async function stepBrowser(ctx: Ctx): Promise<StepResult> {
	if (!ctx.edgeOk)
		return {
			id: "browser",
			status: "불가",
			summary: "Edge 없음",
			reason: "Edge 설치 폴더를 찾지 못했다(설치 명령은 부르지 않는다)",
			commands: [],
		};
	if (!ctx.stackReady)
		return {
			id: "browser",
			status: "불가",
			summary: "스택이 준비되지 않았다",
			reason: "stack 단계가 통과하지 않았다",
			commands: [],
		};
	const base = `http://localhost:${PORTS.proxy}`;
	const rows = await runBrowserChecks(base);
	const shots = await exec(ctx, "browser", [
		"bun",
		"scripts/screenshots.ts",
		"--base",
		base,
	]);
	const failed = rows.some((r) => !r.ok) || shots.exitCode !== 0;
	return {
		id: "browser",
		status: failed ? "실패" : "통과",
		summary: failed
			? "메뉴 상태 단언 또는 촬영 실패"
			: "메뉴·방명록·접근성·키보드 장면 + 스크린샷 3종",
		commands: [strip(shots)],
		lines: rows.map((r) => `${r.id}: ${r.ok ? "통과" : "실패"} — ${r.detail}`),
	};
}

async function stepImages(ctx: Ctx): Promise<StepResult> {
	if (!ctx.dockerOk)
		return {
			id: "images",
			status: "불가",
			summary: "WSL docker 없음",
			reason: "preflight 에서 WSL docker 를 쓸 수 없었다",
			commands: [],
		};
	await ctx.tracker.update({
		containers: [...ctx.tracker.state().containers, "pf-localverify-web"],
	});
	ctx.registry.add("이미지 확인 정리", async () => {
		await runChecked(wsl("docker", "rm", "-f", "pf-localverify-web"));
		// 빌드가 일찍 실패해 이미지가 없었던 경우는 정리할 것이 없는 것이다.
		await runChecked(
			wsl(
				"docker",
				"rmi",
				"-f",
				"pf-localverify-server:local",
				"pf-localverify-web:local",
			),
			{ okStderr: /No such image/i },
		);
	});
	// 스크립트는 파일로 내려 WSL bash 가 읽게 한다 — 명령줄 인자로 여러 줄을 넘기면 따옴표·줄바꿈이 깨진다.
	const scriptPath = relative(ROOT, join(ctx.outDir, "images.sh")).replaceAll(
		"\\",
		"/",
	);
	await Bun.write(join(ctx.outDir, "images.sh"), IMAGES_SCRIPT);
	const run = await exec(ctx, "images", wsl("bash", scriptPath), {
		observeOnly: true,
	});
	const rows = parseImageResults(run.stdout);
	const problems = imageProblems(rows);
	return {
		id: "images",
		status: problems.length === 0 ? "통과" : "실패",
		summary:
			problems.length === 0
				? "빌드·종료 코드 78·web healthz·CSP nonce·우아한 종료"
				: `이미지 확인 문제: ${problems.join(", ")}`,
		commands: [strip(run)],
		lines: rows.map((r) => `${r.id}: ${r.ok ? "통과" : "실패"} — ${r.detail}`),
	};
}

async function stepTeardown(ctx: Ctx): Promise<StepResult> {
	const failedCleanups = await ctx.registry.run();
	const lines: string[] = [];
	const leftovers: string[] = [];
	for (const [name, port] of [
		...Object.entries(PORTS),
		["db", LOCALVERIFY_DB_PORT] as const,
	]) {
		let open = await portOpen("127.0.0.1", port);
		for (let i = 0; i < 5 && open; i += 1) {
			await Bun.sleep(1000);
			open = await portOpen("127.0.0.1", port);
		}
		lines.push(`포트 ${port}(${name}): ${open ? "열려 있음" : "닫힘"}`);
		if (open) leftovers.push(String(port));
	}
	if (ctx.dockerOk) {
		const ps = queryLeftover(await runCommand(composeArgs("ps", "-a", "-q")));
		lines.push(`docker compose -p ${PROJECT} ps -a: ${ps.label}`);
		if (ps.left) leftovers.push("compose");
		// `down -v` 가 컨테이너만 지우고 볼륨이 남으면 다음 실행이 이전 데이터 위에서 시작한다.
		const volumes = queryLeftover(
			await runCommand(
				wsl(
					"docker",
					"volume",
					"ls",
					"-q",
					"--filter",
					`label=com.docker.compose.project=${PROJECT}`,
				),
			),
		);
		lines.push(`docker volume(${PROJECT}): ${volumes.label}`);
		if (volumes.left) leftovers.push("volume");
	}
	if (failedCleanups.length > 0)
		lines.push(`실패한 정리: ${failedCleanups.join(", ")}`);
	if (leftovers.length === 0 && failedCleanups.length === 0)
		await deleteState(ctx.statePath);
	else lines.push("남은 것은 state.json 에 남겨 다음 실행이 회수한다");
	const ok = leftovers.length === 0 && failedCleanups.length === 0;
	return {
		id: "teardown",
		status: ok ? "통과" : "실패",
		summary: ok
			? "프로세스·포트·일회용 DB 정리 완료"
			: `남은 것: ${[...leftovers, ...failedCleanups].join(", ")}`,
		commands: [],
		lines,
	};
}

// ── 진행 ──────────────────────────────────────────────────────

const RUNNERS: Readonly<
	Record<Exclude<StepId, "teardown">, (ctx: Ctx) => Promise<StepResult>>
> = {
	preflight: stepPreflight,
	isolation: stepIsolation,
	l1: stepL1,
	l2: stepL2,
	db: stepDb,
	stack: stepStack,
	live: stepLive,
	browser: stepBrowser,
	images: stepImages,
};
const ORDER = [
	"preflight",
	"isolation",
	"l1",
	"l2",
	"db",
	"stack",
	"live",
	"browser",
	"images",
] as const;

async function runStep(
	ctx: Ctx,
	id: Exclude<StepId, "teardown">,
): Promise<StepResult> {
	try {
		return finalizeStep(await RUNNERS[id](ctx));
	} catch (error) {
		return {
			id,
			status: "실패",
			summary: `예외: ${error instanceof Error ? `${error.name}: ${error.message}` : "알 수 없음"}`,
			commands: [],
		};
	}
}

async function holdForHuman(ctx: Ctx): Promise<void> {
	console.log(
		[
			"",
			"--hold: 스택이 떠 있다. 사람이 확인한다.",
			"  1) GitHub 개발 App 의 콜백 URL 이 http://localhost:8080/api/auth/github/callback 인지 확인",
			"  2) 브라우저에서 http://localhost:8080 로그인",
			"  3) /api/me 의 kind·isAdmin 확인 → 로그아웃 → anonymous 로 돌아오는지 확인",
			"끝나면 Enter(또는 Ctrl+C)를 누른다 — 어느 쪽이든 정리로 간다. 결과는 report.md 의 '사람 확인' 칸에 적는다.",
		].join("\n"),
	);
	for await (const _line of console) break;
	void ctx;
}

async function checkFresh(options: Options): Promise<number> {
	const file = Bun.file(join(options.outDir, "report.json"));
	if (!(await file.exists())) {
		console.log("낡음(보고서 없음) — bun run verify:local 을 먼저 돌린다");
		return 1;
	}
	const saved: unknown = await file.json();
	const stampValue =
		typeof saved === "object" && saved !== null
			? (saved as { stamp?: Stamp }).stamp
			: undefined;
	if (stampValue === undefined) {
		console.log("낡음(보고서에 지문이 없다)");
		return 1;
	}
	const verdict = compareStamp(stampValue, await worktreeStamp(EXCLUDE));
	console.log(verdict);
	return verdict === "신선" ? 0 : 1;
}

async function main(argv: readonly string[]): Promise<number> {
	const parsed = parseArgs(argv);
	if (!parsed.ok) {
		console.error(parsed.error);
		return 2;
	}
	const options = parsed.options;
	if (options.checkFresh) return checkFresh(options);

	const outDir = resolve(ROOT, options.outDir);
	await resetLogs(outDir);
	const registry = createCleanupRegistry();
	const statePath = join(outDir, "state.json");
	const ctx: Ctx = {
		options,
		outDir,
		statePath,
		registry,
		tracker: createTracker(statePath, registry),
		stamp: { head: "?", dirty: false, fingerprint: "?" },
		dockerOk: false,
		edgeOk: false,
		dbEnv: undefined,
		stackReady: false,
	};

	// 신호가 오면 정리를 한 번 돌리고 끝낸다(finally 와 같은 등록부라 두 번 돌지 않는다).
	for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"] as const) {
		process.on(signal, () => {
			void registry.run().then(() => process.exit(130));
		});
	}

	const steps: StepResult[] = [];
	try {
		for (const id of ORDER) {
			if (!shouldRun(options, id)) continue;
			const result = await runStep(ctx, id);
			steps.push(result);
			console.log(`[${id}] ${result.status} — ${result.summary}`);
			if (id === "preflight" && result.status === "실패") break;
			if (id === "stack" && options.hold && ctx.stackReady)
				await holdForHuman(ctx);
			if (options.failAfter === id) {
				console.log(`--fail-after ${id}: 이후 단계를 건너뛰고 정리로 간다`);
				break;
			}
		}
	} finally {
		const teardown = finalizeStep(
			await stepTeardown(ctx).catch((error: unknown) => ({
				id: "teardown" as const,
				status: "실패" as const,
				summary: `예외: ${error instanceof Error ? error.message : "알 수 없음"}`,
				commands: [],
			})),
		);
		steps.push(teardown);
		console.log(`[teardown] ${teardown.status} — ${teardown.summary}`);
	}

	const header = {
		stamp: ctx.stamp,
		excluded: EXCLUDE,
		generatedAt: new Date().toISOString(),
		host: `${process.platform} bun ${Bun.version}`,
		baseCommit: options.baseCommit,
	};
	await Bun.write(join(outDir, "report.md"), renderReport(header, steps));
	await Bun.write(
		join(outDir, "report.json"),
		JSON.stringify({ ...header, steps }, null, 2),
	);
	console.log(`보고서: ${join(options.outDir, "report.md")}`);
	return steps.every(
		(s) => s.status === "통과" || s.status === "불가" || s.status === "건너뜀",
	)
		? 0
		: 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
