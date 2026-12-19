// procs — verify:local 의 프로세스 기동·종료와 정리 등록부(RT-3).
// 띄운 것은 즉시 state.json 에 적고, 정리 함수는 finally·신호·--fail-after 어느 경로로 불려도 한 번만 돈다.
// 창을 닫아 정리를 못 탄 경우의 잔여는 다음 실행의 reclaim 이 기록된 PID 로만 회수한다(다른 프로그램은 건드리지 않는다).

import { cp, mkdir, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

export type CommandResult = {
	readonly exitCode: number;
	readonly stdout: string;
	readonly stderr: string;
};

/** 인자 배열로 명령을 실행하고 끝까지 기다린다. 셸을 거치지 않는다. */
export async function runCommand(
	argv: readonly string[],
	options: {
		readonly cwd?: string;
		readonly env?: Record<string, string | undefined>;
	} = {},
): Promise<CommandResult> {
	const proc = Bun.spawn([...argv], {
		...(options.cwd === undefined ? {} : { cwd: options.cwd }),
		...(options.env === undefined ? {} : { env: options.env }),
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { exitCode, stdout, stderr };
}

/**
 * 정리용 명령 — 종료 코드가 허용 밖이면 던져 정리 등록부가 실패 이름으로 보고하게 한다(REVIEW-5).
 * `okExit` 의 코드나 `okStderr` 에 맞는 오류 출력은 "이미 없음" 같은 정상으로 본다.
 */
export async function runChecked(
	argv: readonly string[],
	options: {
		readonly okExit?: readonly number[];
		readonly okStderr?: RegExp;
	} = {},
): Promise<void> {
	const result = await runCommand(argv);
	if (result.exitCode === 0) return;
	if (options.okExit?.includes(result.exitCode) === true) return;
	if (options.okStderr?.test(result.stderr) === true) return;
	throw new Error(`종료 ${result.exitCode}: ${argv.join(" ")}`);
}

/** 이전 실행의 로그를 비운다 — 보고서가 가리키는 `logs/` 에 이번 실행만 남게 한다(REVIEW-6). state.json 은 `logs/` 밖이다. */
export async function resetLogs(outDir: string): Promise<void> {
	const logs = join(outDir, "logs");
	await rm(logs, { recursive: true, force: true });
	await mkdir(logs, { recursive: true });
}

/** 이미 열려 있는 포트면 던진다 — 다른 서버의 화면을 우리 빌드로 착각하지 않게 한다(REVIEW-4). */
export async function assertPortFree(
	host: string,
	port: number,
): Promise<void> {
	if (await portOpen(host, port))
		throw new Error(
			`포트 ${port} 가 이미 사용 중이다 — 다른 서버를 멈춘 뒤 다시 한다`,
		);
}

/** Next standalone 은 `.next/static` 을 복사해 주지 않는다(KB #128). 원본이 없으면 빌드가 먼저라는 오류로 던진다. */
export async function copyStandaloneStatic(webDir: string): Promise<void> {
	const from = join(webDir, ".next/static");
	const to = join(webDir, ".next/standalone/apps/web/.next/static");
	const exists = await stat(from).then(
		(s) => s.isDirectory(),
		() => false,
	);
	if (!exists)
		throw new Error(`${from} 이 없다 — 먼저 apps/web 에서 build 한다`);
	await rm(to, { recursive: true, force: true });
	await cp(from, to, { recursive: true });
}

// ── 정리 등록부 ────────────────────────────────────────────────

export type CleanupRegistry = {
	/** 정리 함수를 등록한다. 나중에 등록한 것이 먼저 돈다. */
	readonly add: (name: string, fn: () => Promise<void>) => void;
	/** 등록된 정리를 한 번만 돌린다. 여러 번 불러도 같은 결과를 기다린다. */
	readonly run: () => Promise<readonly string[]>;
};

/** 정리 실패 이름 목록(빈 배열이면 전부 성공)을 돌려주는 등록부. 한 함수의 실패가 나머지를 막지 않는다. */
export function createCleanupRegistry(): CleanupRegistry {
	const entries: Array<{
		readonly name: string;
		readonly fn: () => Promise<void>;
	}> = [];
	let running: Promise<readonly string[]> | undefined;
	return {
		add(name, fn) {
			entries.push({ name, fn });
		},
		run() {
			running ??= (async () => {
				const failed: string[] = [];
				for (const entry of entries.toReversed()) {
					try {
						await entry.fn();
					} catch {
						failed.push(entry.name);
					}
				}
				return failed;
			})();
			return running;
		},
	};
}

// ── state.json ────────────────────────────────────────────────

export type TrackedProcess = {
	readonly name: string;
	readonly pid: number;
	/** Windows 프로세스 이름(확장자 없이) — 회수할 때 이 이름이 맞는 것만 종료한다. */
	readonly image: string;
	/** 기록 시각(epoch ms) — PID 재사용 판별에 쓴다. */
	readonly recordedAt: number;
};

export type RunState = {
	readonly processes: readonly TrackedProcess[];
	/** 일회용 compose 프로젝트를 올렸으면 그 이름. */
	readonly composeProject?: string;
	/** 이미지 확인이 띄운 컨테이너 이름. */
	readonly containers: readonly string[];
};

export const EMPTY_STATE: RunState = { processes: [], containers: [] };

function isTrackedProcess(value: unknown): value is TrackedProcess {
	if (typeof value !== "object" || value === null) return false;
	const { name, pid, image, recordedAt } = value as Record<string, unknown>;
	return (
		typeof name === "string" &&
		typeof pid === "number" &&
		typeof image === "string" &&
		typeof recordedAt === "number"
	);
}

export async function readState(path: string): Promise<RunState | undefined> {
	const file = Bun.file(path);
	if (!(await file.exists())) return undefined;
	let parsed: unknown;
	try {
		parsed = await file.json();
	} catch {
		return undefined;
	}
	if (typeof parsed !== "object" || parsed === null) return undefined;
	const { processes, composeProject, containers } = parsed as Record<
		string,
		unknown
	>;
	return {
		processes: Array.isArray(processes)
			? processes.filter(isTrackedProcess)
			: [],
		...(typeof composeProject === "string" ? { composeProject } : {}),
		containers: Array.isArray(containers)
			? containers.filter((c): c is string => typeof c === "string")
			: [],
	};
}

export async function writeState(path: string, state: RunState): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	await Bun.write(path, JSON.stringify(state, null, 2));
}

export async function deleteState(path: string): Promise<void> {
	await rm(path, { force: true });
}

// ── 프로세스 ──────────────────────────────────────────────────

/** 프로세스 트리를 끝낸다. Windows 는 자식까지, 그 밖은 신호. 이미 없으면(taskkill 128) 조용히 넘어가고 그 밖의 실패는 던진다. */
export async function killTree(pid: number): Promise<void> {
	if (process.platform === "win32") {
		await runChecked(["taskkill", "/PID", String(pid), "/T", "/F"], {
			okExit: [128],
		});
		return;
	}
	try {
		process.kill(pid, "SIGTERM");
	} catch {
		// 이미 끝난 프로세스다.
	}
}

/** 이 PID 가 우리가 기록한 프로세스인지. 이름이 기록한 이미지(bun·wsl)와 같고 시작이 기록 시각 이전이어야 한다(PID 재사용 방어). */
export async function isRecordedProcess(
	tracked: TrackedProcess,
): Promise<boolean> {
	if (process.platform !== "win32") return false; // 회수는 Windows 전용 — 다른 OS 는 정리 경로만 믿는다.
	const script = `$p = Get-Process -Id ${tracked.pid} -ErrorAction SilentlyContinue; if ($p) { "$($p.ProcessName)|$($p.StartTime.ToUniversalTime().ToString('o'))" }`;
	const result = await runCommand([
		"powershell",
		"-NoProfile",
		"-Command",
		script,
	]);
	const [name, started] = result.stdout.trim().split("|");
	if (name !== tracked.image || started === undefined) return false;
	const startedAt = Date.parse(started);
	// 같은 PID 를 나중에 받은 다른 프로세스는 기록 시각보다 늦게 시작했다.
	return Number.isFinite(startedAt) && startedAt <= tracked.recordedAt + 2000;
}

export type Tracker = {
	/** 프로세스를 띄우고 즉시 state.json 에 적는다. 정리 등록부에도 종료를 등록한다. */
	readonly spawn: (options: SpawnOptions) => Promise<{ readonly pid: number }>;
	readonly state: () => RunState;
	readonly update: (patch: Partial<RunState>) => Promise<void>;
};

export type SpawnOptions = {
	readonly name: string;
	/** Windows 프로세스 이름(기본 bun). */
	readonly image?: string;
	readonly argv: readonly string[];
	readonly env: Record<string, string | undefined>;
	readonly cwd: string;
	readonly logPath: string;
};

export function createTracker(
	statePath: string,
	registry: CleanupRegistry,
): Tracker {
	let state: RunState = EMPTY_STATE;
	return {
		state: () => state,
		async update(patch) {
			state = { ...state, ...patch };
			await writeState(statePath, state);
		},
		async spawn(options) {
			await mkdir(dirname(options.logPath), { recursive: true });
			const proc = Bun.spawn([...options.argv], {
				cwd: options.cwd,
				env: options.env,
				stdout: Bun.file(options.logPath),
				stderr: Bun.file(options.logPath),
			});
			const tracked: TrackedProcess = {
				name: options.name,
				pid: proc.pid,
				image: options.image ?? "bun",
				recordedAt: Date.now(),
			};
			state = { ...state, processes: [...state.processes, tracked] };
			await writeState(statePath, state);
			registry.add(`종료 ${options.name}`, () => killTree(proc.pid));
			return { pid: proc.pid };
		},
	};
}

// ── 준비 대기 ─────────────────────────────────────────────────

/** TCP 연결이 되는지. 거부·시간 초과는 false. */
export async function portOpen(
	host: string,
	port: number,
	timeoutMs = 1000,
): Promise<boolean> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		const socket = await Promise.race([
			Bun.connect({ hostname: host, port, socket: { data() {}, error() {} } }),
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
			}),
		]);
		socket.end();
		return true;
	} catch {
		return false;
	} finally {
		clearTimeout(timer);
	}
}

/** 주소가 200 을 줄 때까지 기다린다. 못 받으면 마지막 관측 값을 돌려준다. */
export async function waitForOk(
	url: string,
	timeoutMs: number,
): Promise<{ readonly ok: boolean; readonly last: string }> {
	const deadline = Date.now() + timeoutMs;
	let last = "응답 없음";
	while (Date.now() < deadline) {
		try {
			const response = await fetch(url, {
				signal: AbortSignal.timeout(2000),
				redirect: "manual",
			});
			last = `HTTP ${response.status}`;
			if (response.status === 200) return { ok: true, last };
		} catch (error) {
			last = error instanceof Error ? error.name : "오류";
		}
		await Bun.sleep(500);
	}
	return { ok: false, last };
}

/**
 * 이전 실행이 남긴 docker 자원(compose 프로젝트·컨테이너)을 회수하고 state.json 을 지운다.
 * 회수 명령이 실패하면 던진다 — state.json 은 남겨 다음 실행이 다시 회수하게 한다(BUGFINDER-3).
 * 이미 없는 컨테이너는 정상으로 본다.
 */
export async function reclaimDocker(
	previous: RunState,
	statePath: string,
	commands: {
		readonly down: readonly string[];
		readonly remove: (name: string) => readonly string[];
	},
): Promise<string[]> {
	const lines: string[] = [];
	if (previous.composeProject !== undefined) {
		await runChecked(commands.down);
		lines.push(
			`이전 실행 잔여 회수: compose 프로젝트 ${previous.composeProject} down -v`,
		);
	}
	for (const name of previous.containers)
		await runChecked(commands.remove(name), {
			okStderr: /No such container/i,
		});
	await deleteState(statePath);
	return lines;
}
