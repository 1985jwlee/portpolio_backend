// report — verify:local 의 순수 부분: 인자 파싱·단계 결과·보고서 렌더·live-check 로컬 판정.
// 보고서는 원 명령과 원 종료 코드를 그대로 싣는다(요약으로 바꾸지 않는다). 비밀 값은 싣지 않는다.

import type { Stamp } from "./worktree.ts";

export const STEP_IDS = [
	"preflight",
	"isolation",
	"l1",
	"l2",
	"db",
	"stack",
	"live",
	"browser",
	"images",
	"teardown",
] as const;

export type StepId = (typeof STEP_IDS)[number];

export type Status = "통과" | "실패" | "불가" | "건너뜀";

export type CommandRecord = {
	readonly command: string;
	readonly exitCode: number;
	/** 관측용 — 종료 코드가 0 이 아니어도 단계를 실패로 만들지 않는다(예: R-16 의 우회 전 arch). */
	readonly observeOnly?: boolean;
};

export type StepResult = {
	readonly id: StepId;
	readonly status: Status;
	readonly summary: string;
	/** `불가` 일 때 필수. */
	readonly reason?: string;
	readonly commands: readonly CommandRecord[];
	/** 단계가 더 남기는 줄(판정 표·관측값). */
	readonly lines?: readonly string[];
};

export type Options = {
	readonly only: ReadonlySet<StepId> | undefined;
	readonly skip: ReadonlySet<StepId>;
	readonly images: boolean;
	readonly hold: boolean;
	/** 없으면 격리 검사를 돌리지 않는다(사용자 결정 A15). */
	readonly baseCommit: string | undefined;
	readonly outDir: string;
	readonly checkFresh: boolean;
	readonly failAfter: StepId | undefined;
};

export type ParsedArgs =
	| { readonly ok: true; readonly options: Options }
	| { readonly ok: false; readonly error: string };

function isStepId(value: string): value is StepId {
	return (STEP_IDS as readonly string[]).includes(value);
}

function parseStepList(raw: string): ReadonlySet<StepId> | string {
	const ids = new Set<StepId>();
	for (const part of raw.split(",")) {
		if (!isStepId(part)) return `알 수 없는 단계: ${part}`;
		ids.add(part);
	}
	return ids;
}

export function parseArgs(argv: readonly string[]): ParsedArgs {
	let only: ReadonlySet<StepId> | undefined;
	let skip: ReadonlySet<StepId> = new Set();
	let images = false;
	let hold = false;
	let checkFresh = false;
	let baseCommit: string | undefined;
	let outDir = ".local-verify";
	let failAfter: StepId | undefined;
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		const takeValue = (): string | undefined => {
			i += 1;
			return argv[i];
		};
		switch (arg) {
			case "--images":
				images = true;
				break;
			case "--hold":
				hold = true;
				break;
			case "--check-fresh":
				checkFresh = true;
				break;
			case "--only":
			case "--skip": {
				const value = takeValue();
				if (value === undefined)
					return { ok: false, error: `${arg} 에 값이 없다` };
				const list = parseStepList(value);
				if (typeof list === "string") return { ok: false, error: list };
				if (arg === "--only") only = list;
				else skip = list;
				break;
			}
			case "--base-commit": {
				const value = takeValue();
				if (value === undefined || value === "")
					return { ok: false, error: "--base-commit 에 값이 없다" };
				baseCommit = value;
				break;
			}
			case "--out": {
				const value = takeValue();
				if (value === undefined || value === "")
					return { ok: false, error: "--out 에 값이 없다" };
				outDir = value;
				break;
			}
			case "--fail-after": {
				const value = takeValue();
				if (value === undefined || !isStepId(value)) {
					return {
						ok: false,
						error: `--fail-after 값이 단계 이름이 아니다: ${value ?? "(없음)"}`,
					};
				}
				failAfter = value;
				break;
			}
			default:
				return { ok: false, error: `알 수 없는 인자: ${arg ?? ""}` };
		}
	}
	return {
		ok: true,
		options: {
			only,
			skip,
			images,
			hold,
			baseCommit,
			outDir,
			checkFresh,
			failAfter,
		},
	};
}

/** 이 단계를 돌리는가. preflight·teardown 은 정리 보장 때문에 항상 돈다. images 는 `--images` 일 때만. */
export function shouldRun(options: Options, id: StepId): boolean {
	if (id === "preflight" || id === "teardown") return true;
	if (id === "images" && !options.images) return false;
	if (options.skip.has(id)) return false;
	if (options.only !== undefined) return options.only.has(id);
	return true;
}

/** 단계 결과를 확정한다 — 관측 아닌 명령의 종료 코드가 0 이 아니면 실패, 불가에 사유가 없으면 실패. */
export function finalizeStep(step: StepResult): StepResult {
	if (
		step.status === "불가" &&
		(step.reason === undefined || step.reason.trim() === "")
	) {
		return {
			...step,
			status: "실패",
			summary: `${step.summary} (불가 사유 없음 — 실패로 접는다)`,
		};
	}
	const bad = step.commands.find(
		(c) => c.observeOnly !== true && c.exitCode !== 0,
	);
	if (step.status === "통과" && bad !== undefined) {
		return {
			...step,
			status: "실패",
			summary: `${step.summary} (종료 코드 ${bad.exitCode}: ${bad.command})`,
		};
	}
	return step;
}

/**
 * preflight 의 WSL docker 프로브 결과 — 프로브는 관측용이라 판정 명령에 넣지 않고 db·images 의 분기에만 쓴다(BUGFINDER-4).
 * 프로브가 실행조차 못 했으면(`wsl` 없음) `undefined` 이고 docker 없음으로 본다.
 */
export function assessDockerProbe(
	probe: (CommandRecord & { readonly stdout: string }) | undefined,
): { readonly dockerOk: boolean; readonly record: CommandRecord | undefined } {
	if (probe === undefined) return { dockerOk: false, record: undefined };
	const { stdout: _stdout, ...record } = probe;
	return {
		dockerOk: probe.exitCode === 0,
		record: { ...record, observeOnly: true },
	};
}

/** 정리 조회(`ps`·`volume ls`) 한 건의 판정 — 조회 실패는 "비어 있음"이 아니라 잔존으로 접는다(BUGFINDER-2). */
export function queryLeftover(result: {
	readonly exitCode: number;
	readonly stdout: string;
}): { readonly label: string; readonly left: boolean } {
	if (result.exitCode !== 0) return { label: "조회 실패", left: true };
	if (result.stdout.trim() !== "") return { label: "남아 있음", left: true };
	return { label: "비어 있음", left: false };
}

/** 쿠키 없는 로그아웃은 200 이어야 한다(03-api-contract §1, A14). 아니면 live 단계 실패다(A18). */
export function judgeAnonymousLogout(status: number): {
	readonly line: string;
	readonly failed: boolean;
} {
	const failed = status !== 200;
	return {
		line: `POST /api/auth/logout(쿠키 없음): ${status}${failed ? " — 기대(200, 03-api-contract §1)와 다름, 실패" : ""}`,
		failed,
	};
}

// ── BFF 직접 호출 판정 ──────────────────────────────────────

// 연결마다 달라지는 것들. web(Next)이 스스로 더하는 헤더는 비교 방향상 걸리지 않는다.
const PER_CONNECTION_HEADERS = new Set([
	"date",
	"connection",
	"keep-alive",
	"transfer-encoding",
	"content-length",
	"content-encoding",
]);

export type BffObservation = {
	readonly me: {
		readonly status: number;
		readonly contentType: string | null;
		readonly setCookie: readonly string[];
	};
	readonly login: { readonly status: number; readonly location: string | null };
	readonly sameOriginLogout: number;
	readonly otherOriginLogout: number;
	/** 같은 요청을 api 와 web 에 보냈을 때의 응답 헤더 이름. */
	readonly headerNames: readonly {
		readonly path: string;
		readonly api: readonly string[];
		readonly web: readonly string[];
	}[];
};

/** web 포트로 직접 보낸 요청의 판정. api 에만 있는 헤더는 전달 허용 목록에서 빠진 것이다. */
export function judgeBff(seen: BffObservation): {
	readonly lines: readonly string[];
	readonly failed: boolean;
} {
	const lines: string[] = [];
	let failed = false;
	const row = (label: string, ok: boolean, detail: string) => {
		lines.push(`BFF ${label}: ${detail}${ok ? "" : " — 실패"}`);
		if (!ok) failed = true;
	};
	const session = seen.me.setCookie.some((line) => line.startsWith("sid="));
	row(
		"GET /api/me",
		seen.me.status === 200 &&
			seen.me.contentType === "application/json" &&
			session,
		`${seen.me.status}, content-type ${seen.me.contentType ?? "없음"}, 세션 쿠키 ${session ? "있음" : "없음"}`,
	);
	const host = URL.parse(seen.login.location ?? "")?.hostname;
	row(
		"GET /api/auth/github",
		seen.login.status === 302 && host === "github.com",
		`${seen.login.status}, Location 호스트 ${host ?? "없음"}`,
	);
	row(
		"로그아웃(맞는 Origin)",
		seen.sameOriginLogout === 200,
		`${seen.sameOriginLogout}`,
	);
	row(
		"로그아웃(다른 Origin)",
		seen.otherOriginLogout === 403,
		`${seen.otherOriginLogout}`,
	);
	for (const { path, api, web } of seen.headerNames) {
		const missing = api.filter(
			(name) => !PER_CONNECTION_HEADERS.has(name) && !web.includes(name),
		);
		row(
			`헤더 이름 ${path}`,
			missing.length === 0,
			missing.length === 0 ? "api 와 같다" : `빠짐 ${missing.join(", ")}`,
		);
	}
	return { lines, failed };
}

// ── live-check 로컬 판정 ─────────────────────────────────────

export type LiveVerdict = "통과" | "실패" | "로컬 비대상";

export type LiveRow = {
	readonly id: string;
	readonly verdict: LiveVerdict;
	readonly detail: string;
};

// nginx 보안 헤더는 이 로컬 구성(proxy 가 nginx 아님)에서 볼 수 없어 행 전체가 비대상이다.
// 쿠키는 Secure 항목 하나만 비대상이다(COOKIE_SECURE=false) — Set-Cookie 누락·이름·HttpOnly·Path·SameSite 위반은 로컬에서도 보이므로 실패다.
function isLocalNotApplicable(id: string, detail: string): boolean {
	if (id === "security-headers") return true;
	return (
		id === "session-cookie" &&
		detail.split("; ").every((part) => part === "Secure 없음")
	);
}

/** live-check 원 JSON 의 results 를 로컬 판정으로 바꾼다. 모양이 다르면 undefined. */
export function mapLiveResults(body: unknown): LiveRow[] | undefined {
	if (typeof body !== "object" || body === null) return undefined;
	const { results } = body as { results?: unknown };
	if (!Array.isArray(results)) return undefined;
	const rows: LiveRow[] = [];
	for (const item of results) {
		if (typeof item !== "object" || item === null) return undefined;
		const { id, ok, detail } = item as Record<string, unknown>;
		if (
			typeof id !== "string" ||
			typeof ok !== "boolean" ||
			typeof detail !== "string"
		)
			return undefined;
		const verdict: LiveVerdict = isLocalNotApplicable(id, detail)
			? "로컬 비대상"
			: ok
				? "통과"
				: "실패";
		rows.push({ id, verdict, detail });
	}
	return rows;
}

// ── 보고서 ────────────────────────────────────────────────────

export type ReportHeader = {
	readonly stamp: Stamp;
	readonly excluded: readonly string[];
	readonly generatedAt: string;
	readonly host: string;
	readonly baseCommit: string | undefined;
};

export function renderReport(
	header: ReportHeader,
	steps: readonly StepResult[],
): string {
	const out: string[] = ["# verify:local 보고서", ""];
	if (header.stamp.dirty) {
		out.push(
			"> **미커밋 변경 위의 결과다.** 인용 전에 `bun run verify:local --check-fresh` 로 신선도를 확인한다.",
			"",
		);
	}
	out.push(
		`- HEAD: \`${header.stamp.head}\``,
		`- dirty: ${header.stamp.dirty ? "예" : "아니오"}`,
		`- 작업 트리 지문: \`${header.stamp.fingerprint}\``,
		`- 지문 제외 경로: ${header.excluded.map((p) => `\`${p}\``).join(", ")}`,
		`- 기준 커밋(격리): ${header.baseCommit === undefined ? "없음 — --base-commit 미지정이라 isolation 은 건너뜀" : `\`${header.baseCommit}\``}`,
		`- 시각(UTC): ${header.generatedAt}`,
		`- 호스트: ${header.host}`,
		"",
		"| 단계 | 판정 | 요약 |",
		"|---|---|---|",
	);
	for (const step of steps) {
		out.push(
			`| ${step.id} | ${step.status} | ${step.summary.replaceAll("|", "\\|")} |`,
		);
	}
	for (const step of steps) {
		out.push("", `## ${step.id} — ${step.status}`, "");
		if (step.reason !== undefined) out.push(`- 사유: ${step.reason}`);
		for (const c of step.commands) {
			out.push(
				`- \`${c.command}\` → 종료 코드 ${c.exitCode}${c.observeOnly === true ? " (관측용)" : ""}`,
			);
		}
		for (const line of step.lines ?? []) out.push(`- ${line}`);
	}
	out.push(
		"",
		"## 사람 확인",
		"",
		"- 개발 App 콜백 확인·`--hold` 로그인 결과: (대기 — 사람이 적는다. 숫자 ID·Client ID·쿠키 값은 적지 않는다)",
		"",
	);
	return out.join("\n");
}

/**
 * `logs/<단계>.log` 한 항목. `redact` 이면 출력 대신 표식만 남긴다 — 비밀 값을 stdout 으로 읽어 오는 명령용(REVIEW-1).
 */
export function formatLogEntry(
	argv: readonly string[],
	result: {
		readonly stdout: string;
		readonly stderr: string;
		readonly exitCode: number;
	},
	redact = false,
): string {
	const output = redact
		? "[출력 생략 — 비밀]\n"
		: `${result.stdout}${result.stderr}\n`;
	return `$ ${argv.join(" ")}\n${output}[종료 ${result.exitCode}]\n\n`;
}
