// screenshots — 포트폴리오 화면 3종을 Edge(Playwright, channel msedge)로 찍어 docs/portfolio/screenshots/ 에 저장한다.
// 사용: `bun run screenshots [--base http://localhost:8080]` — Bun 으로 실행한다(Node 로 우회하지 않는다).
// `--base` 가 없으면 웹 standalone(.next/standalone, 먼저 `apps/web` 에서 build)을 127.0.0.1:3000 에 스스로 띄우고 반드시 닫는다.
// 모든 장면은 `/api/me` 를 고정 응답으로 가로챈다 — 화면은 실제 빌드이고 데이터만 촬영용 고정값이다(이름은 가짜이며 이름 칸을 가린다).
// Edge 설치 명령은 부르지 않는다. UI 가 바뀌면 이 스크립트로 다시 찍는다.

import { mkdir } from "node:fs/promises";
import { chromium, type Page } from "playwright-core";
import {
	assertPortFree,
	copyStandaloneStatic,
	createCleanupRegistry,
	killTree,
	waitForOk,
} from "./verify-local/procs.ts";
import { worktreeStamp } from "./verify-local/worktree.ts";

/** 촬영·판정용 `/api/me` 고정 응답. 모양은 `apps/web/src/lib/me.ts` 의 `parseMe` 가 받는 계약이다(파일을 import 하지 않는다). */
export const ME_ANONYMOUS = {
	kind: "anonymous",
	displayName: "손님-0000",
	isAdmin: false,
	writeLocked: false,
} as const;
export const ME_SIGNED_IN = {
	kind: "user",
	displayName: "홍길동",
	isAdmin: false,
	writeLocked: false,
} as const;

export const VIEWPORT = { width: 1280, height: 800 } as const;
export const OUT_DIR = "docs/portfolio/screenshots";
export const SCREENSHOT_EXCLUDE = [
	".local-verify/",
	".pipeline-dev/",
	".claude/kb/",
	"graphify-out/",
	"ops-logs/",
	`${OUT_DIR}/`,
];

export type Scene = {
	readonly file: string;
	readonly query: string;
	readonly me: typeof ME_ANONYMOUS | typeof ME_SIGNED_IN;
	/** 이 문구가 보여야 촬영한다 — 없으면 실패. */
	readonly expectText: string;
	/** 가릴 요소(선택자). */
	readonly mask?: string;
};

export const SCENES: readonly Scene[] = [
	{
		file: "home-anonymous.png",
		query: "",
		me: ME_ANONYMOUS,
		expectText: "GitHub로 로그인",
	},
	{
		file: "home-signed-in.png",
		query: "",
		me: ME_SIGNED_IN,
		expectText: "로그아웃",
		mask: ".auth-menu > span:first-child",
	},
	{
		file: "login-error.png",
		query: "?loginError=user_denied",
		me: ME_ANONYMOUS,
		expectText: "GitHub 로그인을 취소했습니다.",
	},
];

/** `/api/me` 를 고정 응답으로 가로챈다. */
export async function interceptMe(
	page: Page,
	body: unknown,
	status = 200,
): Promise<void> {
	await page.route("**/api/me", (route) =>
		route.fulfill({
			status,
			contentType: "application/json",
			body: JSON.stringify(body),
		}),
	);
}

/** 콘솔의 CSP 위반 메시지 수를 센다. */
export function countCspViolations(page: Page): () => number {
	let count = 0;
	page.on("console", (message) => {
		if (/content security policy/i.test(message.text())) count += 1;
	});
	return () => count;
}

function parseBase(argv: readonly string[]): string | undefined | "usage" {
	const at = argv.indexOf("--base");
	if (at < 0) return argv.length === 0 ? undefined : "usage";
	const value = argv[at + 1];
	return value === undefined || argv.length !== 2 ? "usage" : value;
}

async function startStandaloneWeb(
	registry: ReturnType<typeof createCleanupRegistry>,
): Promise<string> {
	// 3000 을 다른 서버가 잡고 있으면 새 프로세스는 조용히 바인드에 실패하고 healthz 는 그 서버가 답한다 — 먼저 멈춘다.
	await assertPortFree("127.0.0.1", 3000);
	await copyStandaloneStatic("apps/web");
	const proc = Bun.spawn(["bun", ".next/standalone/apps/web/server.js"], {
		cwd: "apps/web",
		env: { ...process.env, PORT: "3000", HOSTNAME: "127.0.0.1" },
		stdout: "ignore",
		stderr: "ignore",
	});
	registry.add("웹 standalone 종료", () => killTree(proc.pid));
	const ready = await waitForOk("http://127.0.0.1:3000/healthz", 30_000);
	if (!ready.ok)
		throw new Error(`웹 standalone 이 준비되지 않았다(${ready.last})`);
	return "http://127.0.0.1:3000";
}

async function capture(base: string): Promise<number> {
	const stamp = await worktreeStamp(SCREENSHOT_EXCLUDE);
	await mkdir(OUT_DIR, { recursive: true });
	const browser = await chromium.launch({ channel: "msedge", headless: true });
	try {
		const shots: Array<{ file: string; cspViolations: number }> = [];
		for (const scene of SCENES) {
			const context = await browser.newContext({
				viewport: VIEWPORT,
				deviceScaleFactor: 1,
				locale: "ko-KR",
				timezoneId: "Asia/Seoul",
				colorScheme: "light",
				reducedMotion: "reduce",
			});
			const page = await context.newPage();
			const csp = countCspViolations(page);
			await interceptMe(page, scene.me);
			await page.goto(`${base}/${scene.query}`);
			await page
				.getByText(scene.expectText)
				.first()
				.waitFor({ timeout: 15_000 });
			await page.screenshot({
				path: `${OUT_DIR}/${scene.file}`,
				animations: "disabled",
				...(scene.mask === undefined
					? {}
					: { mask: [page.locator(scene.mask)] }),
			});
			shots.push({ file: scene.file, cspViolations: csp() });
			await context.close();
		}
		await Bun.write(
			`${OUT_DIR}/manifest.json`,
			`${JSON.stringify(
				{
					head: stamp.head,
					dirty: stamp.dirty,
					fingerprint: stamp.fingerprint,
					capturedAtUtc: new Date().toISOString(),
					edgeVersion: browser.version(),
					bunVersion: Bun.version,
					viewport: VIEWPORT,
					note: "화면은 실제 빌드이고 /api/me 응답은 촬영용 고정값이다. 로그인 후 화면의 이름은 가짜이며 이름 칸을 가렸다.",
					shots,
				},
				null,
				2,
			)}\n`,
		);
	} finally {
		await browser.close();
	}
	return 0;
}

async function main(argv: readonly string[]): Promise<number> {
	const parsed = parseBase(argv);
	if (parsed === "usage") {
		console.error("사용법: bun run screenshots [--base http://localhost:8080]");
		return 2;
	}
	const registry = createCleanupRegistry();
	try {
		const base = parsed ?? (await startStandaloneWeb(registry));
		return await capture(base);
	} finally {
		await registry.run();
	}
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
