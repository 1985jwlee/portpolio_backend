// 직접 의존하는 외부 운영 패키지와 Bun 런타임에 상류 저장소의 공개 권고가 해당하는지 본다.
// bun audit 는 저장소 권고 일부를 보지 못한다. 간접 의존은 bun audit 와 Trivy 의 몫이다.
// 종료 코드: 0 통과 · 1 high 이상이 해당하거나 판정 불가 · 2 조회 실패 또는 설정 오류.
import { fileURLToPath } from "node:url";

export type Verdict = "affected" | "not_affected" | "undetermined";

export type Advisory = {
	readonly ghsa_id: string;
	readonly severity: string | null;
	readonly vulnerabilities:
		| readonly {
				readonly package: { readonly name: string | null } | null;
				readonly vulnerable_version_range: string | null;
				readonly patched_versions: string | null;
		  }[]
		| null;
};

export type FailureKind = "transient" | "rejected";

export type Exception = {
	readonly id: string;
	readonly reason: string;
	/** 이 버전 이상에만 적용한다. 그보다 낮으면 막는다. */
	readonly minVersion: string;
	/** YYYY-MM-DD. 이 날까지 유효하다. */
	readonly until: string;
};

export const IGNORED: readonly Exception[] = [
	{
		id: "GHSA-gpj5-g38j-94v9",
		// 둘째 항목 `<= 1.0.0-beta.19` 는 하한이 없어 숫자로는 0.45 줄까지 덮는다.
		reason: "drizzle-orm 0.45 줄은 0.45.2 에서 고쳤다(첫째 항목)",
		minVersion: "0.45.2",
		until: "2027-03-31",
	},
];

export const TARGETS: Readonly<
	Record<
		string,
		{ readonly repo: string; readonly packages: readonly string[] }
	>
> = {
	bun: { repo: "oven-sh/bun", packages: ["bun"] },
	elysia: { repo: "elysiajs/elysia", packages: ["elysia"] },
	"@elysiajs/eden": { repo: "elysiajs/eden", packages: ["@elysiajs/eden"] },
	// next 저장소는 패키지 이름 칸을 비우거나 next.js 로 적은 권고가 있다.
	next: { repo: "vercel/next.js", packages: ["next", "next.js", ""] },
	react: { repo: "facebook/react", packages: ["react"] },
	"react-dom": { repo: "facebook/react", packages: ["react-dom"] },
	"next-intl": { repo: "amannn/next-intl", packages: ["next-intl"] },
	"@tanstack/react-query": {
		repo: "TanStack/query",
		packages: ["@tanstack/react-query"],
	},
	"drizzle-orm": {
		repo: "drizzle-team/drizzle-orm",
		packages: ["drizzle-orm"],
	},
	"@sinclair/typebox": {
		repo: "sinclairzx81/typebox",
		packages: ["@sinclair/typebox", "typebox"],
	},
};

// ── 버전과 범위 ─────────────────────────────────────────────

type Version = {
	readonly core: readonly [number, number, number];
	readonly pre: string | undefined;
};

type Operator = ">=" | ">" | "<=" | "<" | "=";

type Comparator = { readonly op: Operator; readonly version: Version };

const EXACT_VERSION = /^\d+\.\d+\.\d+(-[\w.]+)?$/;
// 연산자(선택) + 버전. 패치 자리는 `?`, minor 자리는 `x` 가 올 수 있다.
const TOKEN =
	/(>=|=>|<=|≥|≤|<|>|=)?\s*v?(\d+(?:\.(?:\d+|x|\?))*(?:-[0-9A-Za-z][\w.]*)?)/g;

function parseVersion(text: string): Version {
	const dash = text.indexOf("-");
	const numbers = (dash < 0 ? text : text.slice(0, dash))
		.split(".")
		.map(Number);
	return {
		core: [numbers[0] ?? 0, numbers[1] ?? 0, numbers[2] ?? 0],
		pre: dash < 0 ? undefined : text.slice(dash + 1),
	};
}

function compareVersions(a: Version, b: Version): number {
	for (const i of [0, 1, 2] as const) {
		if (a.core[i] !== b.core[i]) return a.core[i] - b.core[i];
	}
	if (a.pre === b.pre) return 0;
	// 사전 배포판은 같은 번호의 정식판보다 앞이다.
	if (a.pre === undefined) return 1;
	if (b.pre === undefined) return -1;
	return a.pre.localeCompare(b.pre, "en", { numeric: true });
}

/** `16.3.?` 는 다음 minor, `16.3.x` 는 16.3 줄, `10.x` 는 그 major 전체다. */
function toComparators(op: Operator, text: string): Comparator[] {
	if (text.endsWith(".x")) {
		const parts = text.slice(0, -2).split(".").map(Number);
		const first = parseVersion(parts.join("."));
		const last = parts.length - 1;
		const next = parseVersion(
			parts.with(last, (parts[last] ?? 0) + 1).join("."),
		);
		switch (op) {
			case ">=":
				return [{ op, version: first }];
			case ">":
				return [{ op: ">=", version: next }];
			case "<":
				return [{ op, version: first }];
			case "<=":
				return [{ op: "<", version: next }];
			case "=":
				return [
					{ op: ">=", version: first },
					{ op: "<", version: next },
				];
		}
	}
	if (text.endsWith(".?")) {
		const [major = "0", minor = "0"] = text.split(".");
		return [{ op, version: parseVersion(`${major}.${Number(minor) + 1}.0`) }];
	}
	return [{ op, version: parseVersion(text) }];
}

const OPERATORS: Readonly<Record<string, Operator>> = {
	">=": ">=",
	"=>": ">=",
	"≥": ">=",
	"<=": "<=",
	"≤": "<=",
	"<": "<",
	">": ">",
	"=": "=",
};

function isUpper(op: Operator): boolean {
	return op === "<" || op === "<=";
}

function isLower(op: Operator): boolean {
	return op === ">" || op === ">=";
}

/**
 * 범위를 구간의 합으로 읽는다. 한 구간 안의 비교식은 모두 만족해야 한다.
 * 상한 뒤에 오는 비교식과 나열된 버전은 새 구간이다(`>=13 <15.0.8, >=15 <15.6` 은 두 구간).
 * 모르는 글자가 남으면 undefined 다.
 */
function parseRange(range: string): Comparator[][] | undefined {
	const normalized = range.replace(/(\d)\s+-\s+v?(\d\S*)/g, "$1 <=$2");
	const leftover = normalized.replace(TOKEN, "").replace(/and|[,\s]/g, "");
	const tokens = [...normalized.matchAll(TOKEN)];
	if (leftover !== "" || tokens.length === 0) return undefined;

	const intervals: Comparator[][] = [];
	let current: Comparator[] = [];
	for (const [index, token] of tokens.entries()) {
		const written = OPERATORS[token[1] ?? ""];
		const nextOp = OPERATORS[tokens[index + 1]?.[1] ?? ""];
		// 연산자 없는 버전 뒤에 상한이 오면 하한이다(`10.0.0 <= 12.0.10`, `15.0.0 - 15.4.4`).
		const op =
			written ?? (nextOp !== undefined && isUpper(nextOp) ? ">=" : "=");
		const last = current.at(-1);
		const startsNew =
			last !== undefined && (isUpper(last.op) || last.op === "=" || op === "=");
		if (startsNew) {
			intervals.push(current);
			current = [];
		}
		current.push(...toComparators(op, token[2] ?? ""));
	}
	intervals.push(current);
	return intervals;
}

function satisfies(version: Version, { op, version: bound }: Comparator) {
	const order = compareVersions(version, bound);
	switch (op) {
		case ">=":
			return order >= 0;
		case ">":
			return order > 0;
		case "<=":
			return order <= 0;
		case "<":
			return order < 0;
		case "=":
			return order === 0;
	}
}

/** 고쳐진 버전 칸에서 버전을 뽑는다. `<`·`≤` 뒤의 것은 고쳐진 버전이 아니다. */
function patchVersions(text: string | null): Version[] {
	return (
		[...(text ?? "").matchAll(TOKEN)]
			.filter((token) => !isUpper(OPERATORS[token[1] ?? ""] ?? "="))
			// `10.x` 에서 고쳤다고만 적었으면 그 줄을 다 지난 버전부터 고친 것으로 본다.
			.flatMap((token) => toComparators(">", token[2] ?? ""))
			.map((comparator) => comparator.version)
	);
}

function isSameLine(a: Version, b: Version): boolean {
	return a.core[0] === b.core[0] && a.core[1] === b.core[1];
}

/**
 * 현재와 같은 major.minor 의 고친 버전들.
 * `16.3.?`·`10.x` 는 어느 버전인지 적지 않은 것이라 뺀다(경계값으로 바꾸면 다음 줄의 고침으로 읽힌다).
 */
function fixesOnLine(text: string | null, version: Version): Version[] {
	const exact = (text ?? "").replace(/\d+(\.\d+)*\.[x?]/g, "");
	return patchVersions(exact).filter((fix) => isSameLine(fix, version));
}

function judgeRange(
	range: string,
	patched: readonly Version[],
	ownFixes: readonly Version[],
	_lineFixes: readonly Version[],
	version: Version,
): Verdict {
	const intervals = parseRange(range);
	if (intervals === undefined) return "undetermined";

	// 범위에 드는 버전은 아래 두 경우처럼 고쳐진 것이 확실할 때만 뺀다. 애매하면 막는다.
	const fixedLater = ownFixes.some((fix) => compareVersions(fix, version) > 0);

	let verdict: Verdict = "not_affected";
	for (const interval of intervals) {
		// `>=15, >=16` 처럼 하한이 겹치면 뜻이 정해지지 않는다. 가장 낮은 하한만 넘으면 후보다.
		const lowers = interval.filter((c) => isLower(c.op) || c.op === "=");
		const rest = interval.filter((c) => !isLower(c.op));
		const startedBy = (at: Version) =>
			lowers.length === 0 || lowers.some((c) => satisfies(at, c));
		if (!rest.every((c) => satisfies(version, c)) || !startedBy(version)) {
			continue;
		}

		const uppers = interval.filter((c) => isUpper(c.op) || c.op === "=");
		// 1) 이 항목이 현재 줄에서 고쳤다고 적었고, 상한이 그 줄을 직접 가리키지 않는다.
		//    고침보다 뒤에서 시작하는 범위는 남긴다.
		const fixedOnLine =
			!fixedLater &&
			ownFixes.some(startedBy) &&
			!uppers.some((c) => isSameLine(c.version, version));
		// 2) 상한 없는 범위이고 이 항목이 적은 고친 버전이 모두 현재 이하다.
		const fixedBefore =
			uppers.length === 0 &&
			patched.length > 0 &&
			patched.every((p) => compareVersions(p, version) <= 0);
		if (fixedOnLine || fixedBefore) continue;

		if (lowers.length <= 1) return "affected";
		verdict = "undetermined";
	}
	return verdict;
}

export function judgeAdvisory(
	advisory: Advisory,
	packageNames: readonly string[],
	version: string,
): Verdict {
	const current = parseVersion(version);
	const entries = (advisory.vulnerabilities ?? []).filter((entry) =>
		packageNames.includes(entry.package?.name ?? ""),
	);
	// 현재 이하로 나온 같은 줄의 고침. 어느 항목이 적었든 모은다.
	const lineFixes = entries
		.flatMap((entry) => fixesOnLine(entry.patched_versions, current))
		.filter((fix) => compareVersions(current, fix) >= 0);
	const verdicts = entries.map((entry) =>
		judgeRange(
			entry.vulnerable_version_range ?? "",
			patchVersions(entry.patched_versions),
			fixesOnLine(entry.patched_versions, current),
			lineFixes,
			current,
		),
	);
	if (verdicts.includes("affected")) return "affected";
	return verdicts.includes("undetermined") ? "undetermined" : "not_affected";
}

export function isIgnored(
	exceptions: readonly Exception[],
	id: string,
	today: string,
	version: string,
): boolean {
	return exceptions.some(
		(e) =>
			e.id === id &&
			today <= e.until &&
			compareVersions(parseVersion(version), parseVersion(e.minVersion)) >= 0,
	);
}

// ── 직접 의존 ───────────────────────────────────────────────

type Manifest = {
	readonly workspaces?: readonly string[];
	readonly dependencies?: Readonly<Record<string, string>>;
};

/** 워크스페이스의 외부 `dependencies` 와 `.bun-version` 의 Bun. */
export async function directDependencies(
	repoRoot: string,
): Promise<ReadonlyMap<string, string>> {
	const root: Manifest = await Bun.file(`${repoRoot}/package.json`).json();
	const paths = ["package.json"];
	for (const workspace of root.workspaces ?? []) {
		const glob = new Bun.Glob(`${workspace}/package.json`);
		paths.push(...glob.scanSync({ cwd: repoRoot }));
	}

	const found = new Map<string, string>();
	found.set("bun", (await Bun.file(`${repoRoot}/.bun-version`).text()).trim());
	for (const path of paths) {
		const manifest: Manifest = await Bun.file(`${repoRoot}/${path}`).json();
		for (const [name, spec] of Object.entries(manifest.dependencies ?? {})) {
			if (spec.startsWith("workspace:")) continue;
			const other = found.get(name);
			if (other !== undefined && other !== spec) {
				throw new Error(
					`${name} 의 고정 버전이 워크스페이스마다 다르다: ${other}, ${spec}`,
				);
			}
			found.set(name, spec);
		}
	}
	return found;
}

// ── 조회 ────────────────────────────────────────────────────

export function classifyHttpFailure(
	status: number,
	headers: Headers,
): FailureKind {
	if (status >= 500 || status === 429) return "transient";
	const limited =
		headers.has("retry-after") || headers.get("x-ratelimit-remaining") === "0";
	return status === 403 && limited ? "transient" : "rejected";
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

class FetchFailure extends Error {
	constructor(
		readonly kind: FailureKind,
		message: string,
	) {
		super(message);
	}
}

const API = "https://api.github.com/";
const TIMEOUT_MS = 10_000;

function isAdvisory(value: unknown): value is Advisory {
	if (typeof value !== "object" || value === null) return false;
	const advisory = value as Partial<Advisory>;
	return (
		typeof advisory.ghsa_id === "string" &&
		(advisory.severity === null || typeof advisory.severity === "string") &&
		(advisory.vulnerabilities === null ||
			Array.isArray(advisory.vulnerabilities))
	);
}

async function request(
	url: string,
	fetchFn: Fetch,
	token: string | undefined,
): Promise<{ readonly body: string; readonly headers: Headers }> {
	const headers: Record<string, string> = {
		accept: "application/vnd.github+json",
		"user-agent": "check-advisories",
	};
	if (token !== undefined) headers.authorization = `Bearer ${token}`;

	let response: Response;
	let body: string;
	try {
		response = await fetchFn(url, {
			headers,
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		body = await response.text();
	} catch (error) {
		// 연결 실패와 마감 초과. 오류 문구에는 요청 헤더가 실리지 않게 이름만 남긴다.
		const name = error instanceof Error ? error.name : "Error";
		throw new FetchFailure("transient", `연결 실패 또는 마감 초과(${name})`);
	}
	if (!response.ok) {
		throw new FetchFailure(
			classifyHttpFailure(response.status, response.headers),
			`HTTP ${response.status}`,
		);
	}
	return { body, headers: response.headers };
}

async function fetchAdvisories(
	repo: string,
	fetchFn: Fetch,
	token: string | undefined,
): Promise<Advisory[]> {
	const advisories: Advisory[] = [];
	let url: string | undefined =
		`${API}repos/${repo}/security-advisories?state=published&per_page=100`;
	while (url !== undefined) {
		// 토큰은 api.github.com 밖으로 보내지 않는다.
		if (!url.startsWith(API)) {
			throw new FetchFailure("rejected", "다음 페이지의 호스트가 다르다");
		}
		const { body, headers } = await request(url, fetchFn, token);
		let page: unknown;
		try {
			page = JSON.parse(body);
		} catch {
			throw new FetchFailure("rejected", "응답이 JSON 이 아니다");
		}
		if (!Array.isArray(page) || !page.every(isAdvisory)) {
			throw new FetchFailure("rejected", "응답 모양이 다르다");
		}
		advisories.push(...page);
		url = headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
	}
	return advisories;
}

// ── 검사 ────────────────────────────────────────────────────

export type CheckInput = {
	readonly dependencies: ReadonlyMap<string, string>;
	readonly fetchFn: Fetch;
	readonly token: string | undefined;
	/** YYYY-MM-DD */
	readonly today: string;
	readonly allowUnreachable: boolean;
	readonly exceptions: readonly Exception[];
	readonly log: (line: string) => void;
};

// 심각도가 비어 있거나 모르는 값이면 막는 쪽으로 본다.
function isBlocking(severity: string | null): boolean {
	return severity !== "low" && severity !== "medium";
}

/** 종료 코드를 돌려준다. */
export async function runCheck(input: CheckInput): Promise<number> {
	const { dependencies, today, exceptions, log } = input;
	for (const [name, version] of dependencies) {
		if (TARGETS[name] === undefined) {
			log(`ADVISORY-config ${name}: 감시 대상(TARGETS)에 없는 의존이다`);
			return 2;
		}
		if (!EXACT_VERSION.test(version)) {
			log(`ADVISORY-config ${name}: 정확한 버전이 아니다(${version})`);
			return 2;
		}
	}

	let blocked = 0;
	let failed = false;
	for (const [name, version] of dependencies) {
		const target = TARGETS[name];
		if (target === undefined) continue;
		let advisories: Advisory[];
		try {
			advisories = await fetchAdvisories(
				target.repo,
				input.fetchFn,
				input.token,
			);
		} catch (error) {
			if (!(error instanceof FetchFailure)) throw error;
			const tolerated = input.allowUnreachable && error.kind === "transient";
			log(
				`${tolerated ? "경고: " : ""}ADVISORY-fetch-${error.kind} ${name} (${target.repo}: ${error.message})`,
			);
			failed ||= !tolerated;
			continue;
		}
		for (const advisory of advisories) {
			const verdict = judgeAdvisory(advisory, target.packages, version);
			if (verdict === "not_affected") continue;
			const line = `ADVISORY-${verdict} ${name}@${version} ${advisory.ghsa_id} (${advisory.severity})`;
			if (isIgnored(exceptions, advisory.ghsa_id, today, version)) {
				log(`${line} — 예외로 뺐다`);
				continue;
			}
			const exception = exceptions.find((e) => e.id === advisory.ghsa_id);
			if (exception === undefined) log(line);
			else if (today > exception.until) log(`${line} — 예외 만료`);
			else log(`${line} — 예외는 ${exception.minVersion} 이상에만 적용`);
			if (isBlocking(advisory.severity)) blocked += 1;
		}
	}

	log(`check:advisories: 대상 ${dependencies.size} · high 이상 ${blocked}`);
	// 이미 찾은 해당 권고는 조회 실패보다 우선한다.
	if (blocked > 0) return 1;
	return failed ? 2 : 0;
}

if (import.meta.main) {
	const root = fileURLToPath(new URL("../", import.meta.url)).replace(
		/[\\/]$/,
		"",
	);
	try {
		process.exitCode = await runCheck({
			dependencies: await directDependencies(root),
			fetchFn: fetch,
			token: process.env.GITHUB_TOKEN || undefined,
			today: new Date().toISOString().slice(0, 10),
			allowUnreachable: process.argv.includes("--allow-unreachable"),
			exceptions: IGNORED,
			log: (line) => console.log(line),
		});
	} catch (error) {
		console.log(
			`ADVISORY-config ${error instanceof Error ? error.message : String(error)}`,
		);
		process.exitCode = 2;
	}
}
