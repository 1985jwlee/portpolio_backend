// worktree — 보고서가 어느 코드의 결과인지 남기는 작업 트리 지문(RT-2). SHA 만으로는 커밋 전 변경을 못 구별한다.

import { runCommand } from "./procs.ts";

export type Stamp = {
	readonly head: string;
	/** 제외 경로를 뺀 미커밋 변경(추적 파일 수정·삭제, 추적 안 된 새 파일)이 있는가. */
	readonly dirty: boolean;
	/** 제외 경로를 뺀 파일 내용 전체의 해시. */
	readonly fingerprint: string;
};

export type Freshness = "신선" | "낡음(HEAD 다름)" | "낡음(작업 트리 다름)";

/** 보고서(a)와 지금(b)을 비교한다. HEAD 가 다르면 지문은 볼 것도 없다. */
export function compareStamp(a: Stamp, b: Stamp): Freshness {
	if (a.head !== b.head) return "낡음(HEAD 다름)";
	if (a.fingerprint !== b.fingerprint) return "낡음(작업 트리 다름)";
	return "신선";
}

function excluded(path: string, exclude: readonly string[]): boolean {
	return exclude.some((prefix) => path === prefix || path.startsWith(prefix));
}

async function git(args: readonly string[]): Promise<string> {
	const result = await runCommand(["git", ...args]);
	if (result.exitCode !== 0)
		throw new Error(`git ${args[0] ?? ""} 실패(종료 ${result.exitCode})`);
	return result.stdout;
}

const splitNul = (text: string): string[] =>
	text.split("\0").filter((p) => p !== "");

/** `exclude` 는 접두 경로 목록(디렉토리는 `/` 로 끝낸다). 보고서·스크린샷처럼 이 도구가 쓰는 산출물을 뺀다. */
export async function worktreeStamp(
	exclude: readonly string[],
): Promise<Stamp> {
	const head = (await git(["rev-parse", "--short", "HEAD"])).trim();
	const tracked = splitNul(await git(["ls-files", "-z", "--cached"]));
	const untracked = splitNul(
		await git(["ls-files", "-z", "--others", "--exclude-standard"]),
	);
	const changed = splitNul(await git(["diff", "--name-only", "-z", "HEAD"]));
	const paths = [...new Set([...tracked, ...untracked])]
		.filter((p) => !excluded(p, exclude))
		.sort();
	const hasher = new Bun.CryptoHasher("sha256");
	for (const path of paths) {
		const file = Bun.file(path);
		// 추적 중이지만 지워진 파일은 "없음" 으로 지문에 반영한다.
		const content = (await file.exists())
			? new Uint8Array(await file.arrayBuffer())
			: undefined;
		hasher.update(
			`${path}\0${content === undefined ? "-" : Bun.hash(content).toString(16)}\n`,
		);
	}
	const dirty = [...changed, ...untracked].some((p) => !excluded(p, exclude));
	return { head, dirty, fingerprint: hasher.digest("hex") };
}
