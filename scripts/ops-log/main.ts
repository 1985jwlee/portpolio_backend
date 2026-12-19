// 운영 로그 → GitHub 이슈 등재 CLI(A6). 기본은 dry-run 이고 `--apply` 를 줄 때만 `gh` 로 쓴다.
// 사용: bun scripts/ops-log/main.ts <로그파일...> [--apply] [--label ops-log] [--min-count 3] [--max-issues 5]
//        [--list-limit 1000] [--gitleaks <명령>]
// 종료 코드: 0 정상(등재 0건 포함) · 1 막힌 이슈 있음(잔여 비밀) · 2 사용법 오류 · 3 gh 실패·라벨 없음·목록 상한 도달
//           · 4 `--apply` 인데 gitleaks 불가(없음·버전 다름)
import { createGhClient, type GhClient, type IssueSummary } from "./gh.ts";
import {
	createGitleaksRunner,
	EXPECTED_GITLEAKS_VERSION,
	type GitleaksRunner,
} from "./gitleaks.ts";
import { renderIssue, renderRecurrenceComment } from "./issue.ts";
import { parseLine } from "./parse.ts";
import { type Group, selectCandidates } from "./policy.ts";

export interface MainDeps {
	readonly gh: GhClient;
	readonly gitleaks: GitleaksRunner;
	readonly readText: (path: string) => Promise<string>;
	readonly out: (line: string) => void;
}

interface Options {
	readonly files: readonly string[];
	readonly apply: boolean;
	readonly label: string;
	readonly minCount: number;
	readonly maxIssues: number;
	readonly listLimit: number;
	readonly gitleaksCommand: string | undefined;
}

const USAGE =
	"사용: bun scripts/ops-log/main.ts <로그파일...> [--apply] [--label ops-log] [--min-count 3] [--max-issues 5] [--list-limit 1000] [--gitleaks <명령>]";
const WSL_GITLEAKS = ["wsl", "-d", "Ubuntu-26.04", "--", "gitleaks"];

function positiveInt(text: string | undefined): number | null {
	const n = Number(text);
	return text !== undefined && Number.isInteger(n) && n > 0 ? n : null;
}

/** 인자를 해석한다. 잘못되면 null(호출자가 종료 코드 2). */
export function parseArgs(argv: readonly string[]): Options | null {
	const files: string[] = [];
	let apply = false;
	let label = "ops-log";
	let minCount = 3;
	let maxIssues = 5;
	let listLimit = 1000;
	let gitleaksCommand: string | undefined;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i] ?? "";
		const value = argv[i + 1];
		switch (arg) {
			case "--apply":
				apply = true;
				break;
			case "--label":
				if (value === undefined) return null;
				label = value;
				i++;
				break;
			case "--gitleaks":
				if (value === undefined) return null;
				gitleaksCommand = value;
				i++;
				break;
			case "--min-count":
			case "--max-issues":
			case "--list-limit": {
				const n = positiveInt(value);
				if (n === null) return null;
				if (arg === "--min-count") minCount = n;
				else if (arg === "--max-issues") maxIssues = n;
				else listLimit = n;
				i++;
				break;
			}
			default:
				if (arg.startsWith("--")) return null;
				files.push(arg);
		}
	}
	return files.length === 0
		? null
		: { files, apply, label, minCount, maxIssues, listLimit, gitleaksCommand };
}

/** 사용 가능한 gitleaks 실행기를 고른다. `--gitleaks` 가 있으면 그것만, 없으면 PATH 다음 WSL 순서다. */
export async function pickGitleaks(
	command: string | undefined,
): Promise<GitleaksRunner> {
	const candidates =
		command === undefined
			? [["gitleaks"], WSL_GITLEAKS]
			: [command.split(/\s+/).filter((p) => p !== "")];
	let first: GitleaksRunner | undefined;
	for (const candidate of candidates) {
		const runner = createGitleaksRunner(candidate);
		first ??= runner;
		if ((await runner.version()) !== null) {
			return runner;
		}
	}
	return first as GitleaksRunner;
}

// 파일 이름이 아니라 내용으로 만든다 — 같은 이름에 새 로그를 받아도, 이름만 바꿔 다시 넣어도 올바르게 갈린다.
function sha256Hex(text: string): string {
	const hasher = new Bun.CryptoHasher("sha256");
	hasher.update(text);
	return hasher.digest("hex");
}

function inputHash8(texts: readonly string[]): string {
	return sha256Hex(texts.map(sha256Hex).sort().join("\n")).slice(0, 8);
}

function fpOfTitle(title: string): string | null {
	return /\[fp:([0-9a-f]{12})\]/.exec(title)?.[1] ?? null;
}

type Action =
	| { kind: "create"; group: Group; title: string; body: string }
	| { kind: "comment"; group: Group; number: number; body: string }
	| { kind: "skip"; group: Group; reason: string }
	| { kind: "blocked"; group: Group; rules: readonly string[] };

async function plan(
	group: Group,
	existing: readonly IssueSummary[],
	deps: MainDeps,
	hash8: string,
	gitleaksOk: boolean,
): Promise<Action> {
	const same = existing.filter((i) => fpOfTitle(i.title) === group.fp);
	const open = same.find((i) => i.state === "OPEN");
	if (open !== undefined) {
		if ((await deps.gh.listInputMarkers(open.number)).includes(hash8)) {
			return {
				kind: "skip",
				group,
				reason: `#${open.number} 에 같은 입력의 표식이 이미 있음`,
			};
		}
		const comment = renderRecurrenceComment(group, { inputHash8: hash8 });
		const blocked = await extraBlock(
			comment.blocked,
			comment.body,
			deps,
			gitleaksOk,
		);
		return blocked.length > 0
			? { kind: "blocked", group, rules: blocked }
			: { kind: "comment", group, number: open.number, body: comment.body };
	}
	const closedNumbers = same.map((i) => i.number);
	const rendered = renderIssue(group, {
		inputHash8: hash8,
		...(closedNumbers.length > 0
			? { recurrenceOf: Math.max(...closedNumbers) }
			: {}),
	});
	if (!rendered.ok) {
		return { kind: "blocked", group, rules: rendered.blocked };
	}
	const blocked = await extraBlock(
		[],
		`${rendered.title}\n${rendered.body}`,
		deps,
		gitleaksOk,
	);
	return blocked.length > 0
		? { kind: "blocked", group, rules: blocked }
		: { kind: "create", group, title: rendered.title, body: rendered.body };
}

// ③ 결과에 ④(gitleaks)를 더한다. gitleaks 를 쓸 수 없는 dry-run 에서는 ③ 결과만 쓴다.
async function extraBlock(
	scanRules: readonly string[],
	text: string,
	deps: MainDeps,
	gitleaksOk: boolean,
): Promise<readonly string[]> {
	if (scanRules.length > 0 || !gitleaksOk) {
		return scanRules;
	}
	const { findings } = await deps.gitleaks.scan(text);
	return findings > 0 ? ["gitleaks"] : [];
}

function describe(action: Action): string {
	const g = action.group;
	const head = `${g.fp}  건수 ${g.count}${g.fatal ? " 치명" : ""}`;
	switch (action.kind) {
		case "create":
			return `새 이슈      ${head}  ${action.title}`;
		case "comment":
			return `댓글 갱신    ${head}  #${action.number}`;
		case "skip":
			return `건너뜀      ${head}  ${action.reason}`;
		case "blocked":
			return `막힘        ${head}  규칙: ${action.rules.join(",")}`;
	}
}

export async function runMain(
	argv: readonly string[],
	deps: MainDeps,
): Promise<number> {
	const opts = parseArgs(argv);
	if (opts === null) {
		deps.out(USAGE);
		return 2;
	}
	const texts: string[] = [];
	for (const file of opts.files) {
		texts.push(await deps.readText(file));
	}
	const lines = texts.flatMap((text) => text.split(/\r?\n/));
	const selection = selectCandidates(
		lines.filter((l) => l.trim() !== "").map(parseLine),
		{ minCount: opts.minCount, maxIssues: opts.maxIssues },
	);

	const version = await deps.gitleaks.version();
	const gitleaksOk = version === EXPECTED_GITLEAKS_VERSION;
	deps.out(
		gitleaksOk
			? `gitleaks ${version} 사용 가능`
			: `gitleaks 없음 또는 버전 불일치(기대 ${EXPECTED_GITLEAKS_VERSION}, 실제 ${version ?? "없음"}) — --apply 불가`,
	);
	if (opts.apply && !gitleaksOk) {
		return 4;
	}

	let existing: readonly IssueSummary[];
	try {
		if (opts.apply && !(await deps.gh.labelExists(opts.label))) {
			deps.out(
				`라벨 ${opts.label} 없음 — 먼저 만든다: gh label create ${opts.label}`,
			);
			return 3;
		}
		existing = await deps.gh.listIssues(opts.label, opts.listLimit);
	} catch (error) {
		deps.out(
			`gh 실패: ${error instanceof Error ? error.message : String(error)}`,
		);
		return 3;
	}
	if (existing.length >= opts.listLimit) {
		deps.out(
			`이슈 목록이 상한(${opts.listLimit})에 닿아 중복 판정을 믿을 수 없다 — --list-limit 를 올려 다시 실행`,
		);
		if (opts.apply) {
			return 3;
		}
	}

	const hash8 = inputHash8(texts);
	const actions: Action[] = [];
	try {
		for (const group of selection.post) {
			actions.push(await plan(group, existing, deps, hash8, gitleaksOk));
		}
	} catch (error) {
		deps.out(
			`검사 실패: ${error instanceof Error ? error.message : String(error)}`,
		);
		return 3;
	}
	for (const action of actions) {
		deps.out(describe(action));
	}
	deps.out(
		`건수 미달 ${selection.belowMin.length} · 상한 초과 ${selection.overflow.length} · 무시(warn ${selection.ignored.warn}, 기타 ${selection.ignored.other}, 해석 불가 ${selection.ignored.parseSkipped})`,
	);

	if (opts.apply) {
		try {
			for (const action of actions) {
				if (action.kind === "create") {
					const number = await deps.gh.createIssue({
						title: action.title,
						body: action.body,
						label: opts.label,
					});
					deps.out(`등재 #${number}  ${action.group.fp}`);
				} else if (action.kind === "comment") {
					await deps.gh.addComment(action.number, action.body);
					deps.out(`댓글 #${action.number}  ${action.group.fp}`);
				}
			}
		} catch (error) {
			deps.out(
				`gh 실패: ${error instanceof Error ? error.message : String(error)}`,
			);
			return 3;
		}
	} else {
		deps.out("dry-run — 아무것도 쓰지 않았다(--apply 로 등재)");
	}
	return actions.some((a) => a.kind === "blocked") ? 1 : 0;
}

if (import.meta.main) {
	const gitleaksCommand = (() => {
		const i = process.argv.indexOf("--gitleaks");
		return i >= 0 ? process.argv[i + 1] : undefined;
	})();
	process.exit(
		await runMain(process.argv.slice(2), {
			gh: createGhClient(),
			gitleaks: await pickGitleaks(gitleaksCommand),
			readText: (path) => Bun.file(path).text(),
			out: (line) => console.log(line),
		}),
	);
}
