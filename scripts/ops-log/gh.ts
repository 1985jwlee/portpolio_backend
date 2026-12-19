// `gh` 호출 경계 — 셸 없이 인자 배열로만 부른다. 토큰·환경변수를 읽거나 넘기지 않고 `gh` 의 현재 로그인을 쓴다.

export interface IssueSummary {
	readonly number: number;
	readonly title: string;
	readonly state: "OPEN" | "CLOSED";
}

export interface GhClient {
	listIssues(label: string, limit: number): Promise<readonly IssueSummary[]>;
	/** 이슈 본문과 댓글 본문에서 `ops-log-input` 표식(해시 8자)만 뽑아 돌려준다. */
	listInputMarkers(number: number): Promise<readonly string[]>;
	createIssue(input: {
		title: string;
		body: string;
		label: string;
	}): Promise<number>;
	addComment(number: number, body: string): Promise<void>;
	labelExists(label: string): Promise<boolean>;
}

async function gh(args: readonly string[], stdin?: string): Promise<string> {
	const proc = Bun.spawn(["gh", ...args], {
		stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	const code = await proc.exited;
	if (code !== 0) {
		throw new Error(
			`gh ${args[0] ?? ""} ${args[1] ?? ""} 실패(종료 코드 ${code}): ${stderr.trim().slice(0, 200)}`,
		);
	}
	return stdout;
}

const INPUT_MARKER = /<!-- ops-log-input:([0-9a-f]{8}) -->/g;

export function createGhClient(): GhClient {
	return {
		async listIssues(label, limit) {
			const out = await gh([
				"issue",
				"list",
				"--label",
				label,
				"--state",
				"all",
				"--limit",
				String(limit),
				"--json",
				"number,title,state",
			]);
			return JSON.parse(out) as IssueSummary[];
		},
		async listInputMarkers(number) {
			const out = await gh([
				"issue",
				"view",
				String(number),
				"--json",
				"body,comments",
			]);
			const { body, comments } = JSON.parse(out) as {
				body: string;
				comments: { body: string }[];
			};
			return [body, ...comments.map((c) => c.body)].flatMap((text) =>
				[...text.matchAll(INPUT_MARKER)].map((m) => m[1] ?? ""),
			);
		},
		async createIssue({ title, body, label }) {
			const out = await gh(
				[
					"issue",
					"create",
					"--title",
					title,
					"--label",
					label,
					"--body-file",
					"-",
				],
				body,
			);
			const match = /\/issues\/(\d+)/.exec(out);
			if (!match) {
				throw new Error("gh issue create 출력에서 이슈 번호를 찾지 못했다");
			}
			return Number(match[1]);
		},
		async addComment(number, body) {
			await gh(["issue", "comment", String(number), "--body-file", "-"], body);
		},
		async labelExists(label) {
			const out = await gh([
				"label",
				"list",
				"--json",
				"name",
				"--limit",
				"1000",
			]);
			return (JSON.parse(out) as { name: string }[]).some(
				(l) => l.name === label,
			);
		},
	};
}
