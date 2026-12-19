import { describe, expect, test } from "bun:test";
import { fingerprintOf } from "./fingerprint.ts";
import type { GhClient, IssueSummary } from "./gh.ts";
import { EXPECTED_GITLEAKS_VERSION, type GitleaksRunner } from "./gitleaks.ts";
import { fpTag } from "./issue.ts";
import { runMain } from "./main.ts";
import { parseLine, toEvent } from "./parse.ts";

const rec = (msg: string, extra: Record<string, unknown> = {}) =>
	JSON.stringify({
		level: "error",
		app: "api",
		msg,
		"err.kind": "infra",
		...extra,
	});
const fpOf = (msg: string) => {
	const e = toEvent(parseLine(rec(msg)));
	if (!e) throw new Error("이벤트 아님");
	return fingerprintOf(e);
};

interface Calls {
	create: number;
	comment: number;
}
function fakes(opts: {
	issues?: IssueSummary[];
	markers?: string[];
	label?: boolean;
	version?: string | null;
	findings?: number;
}) {
	const calls: Calls = { create: 0, comment: 0 };
	const gh: GhClient = {
		listIssues: async () => opts.issues ?? [],
		listInputMarkers: async () => opts.markers ?? [],
		createIssue: async () => {
			calls.create++;
			return 100;
		},
		addComment: async () => {
			calls.comment++;
		},
		labelExists: async () => opts.label ?? true,
	};
	const gitleaks: GitleaksRunner = {
		version: async () =>
			opts.version === undefined ? EXPECTED_GITLEAKS_VERSION : opts.version,
		scan: async () => ({ findings: opts.findings ?? 0 }),
	};
	return { calls, gh, gitleaks };
}

async function run(args: string[], log: string, f: ReturnType<typeof fakes>) {
	const out: string[] = [];
	const code = await runMain(args, {
		gh: f.gh,
		gitleaks: f.gitleaks,
		readText: async () => log,
		out: (l) => out.push(l),
	});
	return { code, out: out.join("\n") };
}

const three = [rec("처리 실패"), rec("처리 실패"), rec("처리 실패")].join("\n");

describe("runMain", () => {
	test("인자가 없으면 2", async () => {
		expect((await run([], "", fakes({}))).code).toBe(2);
		expect((await run(["a.log", "--min-count", "0"], "", fakes({}))).code).toBe(
			2,
		);
	});
	test("dry-run 은 createIssue·addComment 를 부르지 않는다", async () => {
		const f = fakes({});
		const r = await run(["a.log"], three, f);
		expect(r.code).toBe(0);
		expect(r.out).toContain("새 이슈");
		expect(f.calls).toEqual({ create: 0, comment: 0 });
	});
	test("--apply 는 새 이슈 1건을 만든다", async () => {
		const f = fakes({});
		expect((await run(["a.log", "--apply"], three, f)).code).toBe(0);
		expect(f.calls).toEqual({ create: 1, comment: 0 });
	});
	test("열린 같은 지문 → 새 이슈 없음, --apply 면 댓글 1", async () => {
		const issues: IssueSummary[] = [
			{ number: 5, title: `x ${fpTag(fpOf("처리 실패"))}`, state: "OPEN" },
		];
		const f = fakes({ issues });
		expect((await run(["a.log", "--apply"], three, f)).code).toBe(0);
		expect(f.calls).toEqual({ create: 0, comment: 1 });
	});
	test("같은 입력 해시 댓글이 이미 있으면 댓글 0", async () => {
		const issues: IssueSummary[] = [
			{ number: 5, title: `x ${fpTag(fpOf("처리 실패"))}`, state: "OPEN" },
		];
		// 입력 해시는 파일 이름에서 나오므로 같은 이름으로 두 번 돌려 비교한다.
		let captured = "";
		const f = fakes({ issues });
		f.gh.addComment = async (_n, body) => {
			captured = body;
		};
		await run(["a.log", "--apply"], three, f);
		const marker = /ops-log-input:([0-9a-f]{8})/.exec(captured)?.[1] ?? "";
		const g = fakes({ issues, markers: [marker] });
		await run(["a.log", "--apply"], three, g);
		expect(g.calls.comment).toBe(0);
	});
	test("닫힌 것만 있으면 재발 표기로 새로 만든다", async () => {
		const issues: IssueSummary[] = [
			{ number: 5, title: `x ${fpTag(fpOf("처리 실패"))}`, state: "CLOSED" },
		];
		const f = fakes({ issues });
		let body = "";
		f.gh.createIssue = async (i) => {
			body = i.body;
			f.calls.create++;
			return 9;
		};
		await run(["a.log", "--apply"], three, f);
		expect(f.calls.create).toBe(1);
		expect(body).toContain("재발 — 이전 #5");
	});
	test("라벨 없음 → 3, 쓰기 0", async () => {
		const f = fakes({ label: false });
		expect((await run(["a.log", "--apply"], three, f)).code).toBe(3);
		expect(f.calls).toEqual({ create: 0, comment: 0 });
	});
	test("목록 = 상한 → --apply 는 3, 쓰기 0", async () => {
		const issues: IssueSummary[] = [
			{ number: 1, title: "무관", state: "OPEN" },
		];
		const f = fakes({ issues });
		expect(
			(await run(["a.log", "--apply", "--list-limit", "1"], three, f)).code,
		).toBe(3);
		expect(f.calls).toEqual({ create: 0, comment: 0 });
	});
	test("gitleaks 없음 → --apply 는 4·쓰기 0, dry-run 은 계속된다", async () => {
		const f = fakes({ version: null });
		expect((await run(["a.log", "--apply"], three, f)).code).toBe(4);
		expect(f.calls).toEqual({ create: 0, comment: 0 });
		expect((await run(["a.log"], three, fakes({ version: null }))).code).toBe(
			0,
		);
	});
	test("gitleaks 발견 1 → 그 이슈만 막히고 종료 1", async () => {
		const f = fakes({ findings: 1 });
		const r = await run(["a.log", "--apply"], three, f);
		expect(r.code).toBe(1);
		expect(r.out).toContain("규칙: gitleaks");
		expect(f.calls.create).toBe(0);
	});
	// 상태 있는 가짜 — 만든 이슈·댓글이 다음 실행의 조회에 보인다.
	function stateful() {
		const issues: {
			number: number;
			title: string;
			body: string;
			comments: string[];
		}[] = [];
		const gh: GhClient = {
			listIssues: async () =>
				issues.map((i) => ({
					number: i.number,
					title: i.title,
					state: "OPEN" as const,
				})),
			listInputMarkers: async (n) => {
				const i = issues.find((x) => x.number === n);
				return [i?.body ?? "", ...(i?.comments ?? [])].flatMap((t) =>
					[...t.matchAll(/<!-- ops-log-input:([0-9a-f]{8}) -->/g)].map(
						(m) => m[1] ?? "",
					),
				);
			},
			createIssue: async ({ title, body }) => {
				issues.push({ number: issues.length + 1, title, body, comments: [] });
				return issues.length;
			},
			addComment: async (n, body) => {
				issues.find((x) => x.number === n)?.comments.push(body);
			},
			labelExists: async () => true,
		};
		return { issues, gh, gitleaks: fakes({}).gitleaks };
	}
	async function runWith(
		file: string,
		text: string,
		s: ReturnType<typeof stateful>,
	) {
		return await runMain([file, "--apply"], {
			gh: s.gh,
			gitleaks: s.gitleaks,
			readText: async () => text,
			out: () => {},
		});
	}
	test("같은 입력으로 연속 2회 --apply → 2회차는 댓글 0 — REVIEW-2", async () => {
		const s = stateful();
		await runWith("a.log", three, s);
		await runWith("a.log", three, s);
		expect(s.issues).toHaveLength(1);
		expect(s.issues[0]?.comments).toHaveLength(0);
	});
	test("같은 이름·다른 내용이면 갱신 댓글이 계속 달린다 — REVIEW-3", async () => {
		const s = stateful();
		const log = (n: number) =>
			Array.from({ length: n }, () => rec("처리 실패")).join("\n");
		await runWith("qd.log", log(3), s);
		await runWith("qd.log", log(5), s);
		await runWith("qd.log", log(7), s);
		expect(s.issues[0]?.comments).toHaveLength(2);
	});
	test("다른 이름·같은 내용이면 중복 댓글이 없다 — REVIEW-3", async () => {
		const s = stateful();
		await runWith("a.log", three, s);
		await runWith("b.log", three, s);
		expect(s.issues[0]?.comments).toHaveLength(0);
	});
	test("잔여 비밀(③)이면 막히고 종료 1", async () => {
		const bad = Array.from({ length: 3 }, () => rec("dsn: Zk9xxx")).join("\n");
		const f = fakes({});
		expect((await run(["a.log", "--apply"], bad, f)).code).toBe(1);
		expect(f.calls.create).toBe(0);
	});
});
