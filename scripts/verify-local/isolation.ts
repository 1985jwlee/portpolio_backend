// isolation — 로그인 경로 보호(A9). 기준 커밋 대비 순 변경 중 보호 경로에 닿은 것을 찾는다.
// 허용 블록은 hunk 의 **기준 커밋 쪽 줄 범위**로 판정한다 — 수정으로 블록이 늘어도 기준 파일의 줄 번호는 밀리지 않는다.

import { runCommand } from "./procs.ts";

/** `git diff -U0` 의 `@@ -start,count` — 기준 쪽 범위. count 0 은 start 줄 뒤에 끼운 순수 삽입. */
export type Hunk = { readonly start: number; readonly count: number };

export type AllowedBlock = { readonly from: number; readonly to: number };

export type IsolationInput = {
	readonly changedPaths: readonly string[];
	readonly hunks: Readonly<Record<string, readonly Hunk[]>>;
	/** 접두 경로(`/` 로 끝나면 디렉토리) 또는 파일 전체 경로. */
	readonly protectedPaths: readonly string[];
	readonly allowedBlocks: Readonly<Record<string, AllowedBlock>>;
};

function isProtected(path: string, protectedPaths: readonly string[]): boolean {
	return protectedPaths.some((p) =>
		p.endsWith("/") ? path.startsWith(p) : path === p,
	);
}

function hunkAllowed(hunk: Hunk, block: AllowedBlock): boolean {
	if (hunk.count === 0)
		return hunk.start >= block.from && hunk.start < block.to;
	return hunk.start >= block.from && hunk.start + hunk.count - 1 <= block.to;
}

/** 위반 설명 목록(빈 배열이면 격리됨). */
export function isolationViolations(input: IsolationInput): string[] {
	const violations: string[] = [];
	for (const path of input.changedPaths) {
		if (!isProtected(path, input.protectedPaths)) continue;
		const block = input.allowedBlocks[path];
		if (block === undefined) {
			violations.push(`${path}: 보호 경로 변경`);
			continue;
		}
		const hunks = input.hunks[path] ?? [];
		for (const hunk of hunks) {
			if (!hunkAllowed(hunk, block)) {
				violations.push(
					`${path}: 기준 ${hunk.start},${hunk.count} 가 허용 블록 ${block.from}-${block.to} 밖`,
				);
			}
		}
	}
	return violations;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+/gm;

/** `git diff -U0` 출력에서 기준 쪽 범위를 뽑는다. 개수 생략은 1 이다. */
export function parseHunks(diff: string): Hunk[] {
	return [...diff.matchAll(HUNK_HEADER)].map((m) => ({
		start: Number(m[1]),
		count: m[2] === undefined ? 1 : Number(m[2]),
	}));
}

export type IsolationFacts = {
	readonly input: IsolationInput;
	readonly baseIsAncestor: boolean;
	/** 기준..HEAD 사이에 보호 경로를 건드린 커밋(되돌렸어도 보인다). */
	readonly protectedLog: string;
};

const splitNul = (text: string): string[] =>
	text.split("\0").filter((p) => p !== "");

/**
 * git 에서 판정 재료를 모은다. 순 변경 = 기준 대비 HEAD + 작업 트리 + 추적 안 된 새 파일.
 * `cwd` 는 시험이 임시 저장소를 가리킬 때만 준다.
 */
export async function collectIsolationFacts(
	base: string,
	protectedPaths: readonly string[],
	allowedBlocks: Readonly<Record<string, AllowedBlock>>,
	cwd?: string,
): Promise<IsolationFacts> {
	const run = (argv: readonly string[]) =>
		runCommand(argv, cwd === undefined ? {} : { cwd });
	const ancestor = await run([
		"git",
		"merge-base",
		"--is-ancestor",
		base,
		"HEAD",
	]);
	// --no-renames: rename 감지가 켜져 있으면 보호 원본의 삭제가 목적지 경로 한 줄로 접혀 원본이 목록에서 사라진다(BUGFINDER-5).
	const diffNames = await run([
		"git",
		"diff",
		"--no-renames",
		"--name-only",
		"-z",
		base,
	]);
	const others = await run([
		"git",
		"ls-files",
		"-z",
		"--others",
		"--exclude-standard",
	]);
	const changedPaths = [
		...new Set([...splitNul(diffNames.stdout), ...splitNul(others.stdout)]),
	];
	const hunks: Record<string, readonly Hunk[]> = {};
	for (const path of Object.keys(allowedBlocks)) {
		const diff = await run(["git", "diff", "-U0", base, "--", path]);
		hunks[path] = parseHunks(diff.stdout);
	}
	const log = await run([
		"git",
		"log",
		"--oneline",
		`${base}..HEAD`,
		"--",
		...protectedPaths,
	]);
	return {
		input: { changedPaths, hunks, protectedPaths, allowedBlocks },
		baseIsAncestor: ancestor.exitCode === 0,
		protectedLog: log.stdout.trim(),
	};
}
