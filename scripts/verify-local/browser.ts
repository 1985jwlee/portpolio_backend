// browser — `browser` 단계: Edge 로 메뉴의 네 상태, 방명록 장면, 접근성(axe)·키보드 장면을 단언한다. 렌더 변화는 diff 로 증명되지 않으므로 화면으로 본다.
// ⓐ 실제 /api/me(익명) ⓑ 익명+loginError ⓒ 로그인 고정 응답 ⓓ 429+loginError(오류 분기의 notice, 17-8 ①).

import { createRequire } from "node:module";
import {
	type Browser,
	type BrowserContextOptions,
	chromium,
	type Locator,
	type Page,
	type Route,
} from "playwright-core";
import {
	countCspViolations,
	interceptMe,
	ME_ANONYMOUS,
	ME_SIGNED_IN,
	VIEWPORT,
} from "../screenshots.ts";

export type BrowserRow = {
	readonly id: string;
	readonly ok: boolean;
	readonly detail: string;
};

const LOGIN_FAILED = "로그인에 실패했습니다. 잠시 뒤 다시 시도해 주세요.";
const STATUS_UNKNOWN = "로그인 상태를 확인하지 못했습니다.";

async function sees(page: Page, text: string): Promise<boolean> {
	try {
		await page.getByText(text).first().waitFor({ timeout: 10_000 });
		return true;
	} catch {
		return false;
	}
}

async function allSeen(
	page: Page,
	texts: readonly string[],
): Promise<string[]> {
	const missing: string[] = [];
	for (const text of texts) {
		if (!(await sees(page, text))) missing.push(text);
	}
	return missing;
}

function row(id: string, missing: readonly string[], extra = ""): BrowserRow {
	return missing.length === 0
		? { id, ok: true, detail: `기대 문구 모두 보임${extra}` }
		: { id, ok: false, detail: `보이지 않음: ${missing.join(" / ")}${extra}` };
}

/** `/apiary` 응답의 CSP 헤더(R-12 관측)를 읽는다. 있으면 그 존재 여부만 낸다 — 판정이 아니라 관측이다. */
async function observeApiaryCsp(base: string): Promise<string> {
	const response = await fetch(`${base}/apiary`, { redirect: "manual" });
	const csp = response.headers.get("content-security-policy");
	return `/apiary 상태 ${response.status}, CSP 헤더 ${csp === null ? "없음" : "있음"}(R-12 관측)`;
}

// ── 방명록·접근성·키보드 장면 ───────────────────────────────────────────

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"];
const ENTRIES_URL = "**/api/entries*";
const TAB_LIMIT = 60;
// 작성 폼의 제출 버튼 — 이름 변경 대화상자에도 제출 버튼이 있어 폼을 집는다.
const SUBMIT = 'form.card button[type="submit"]';

function expect(ok: boolean, what: string): void {
	if (!ok) throw new Error(what);
}

async function shown(page: Page, text: string): Promise<void> {
	await page.getByText(text).first().waitFor({ timeout: 10_000 });
}

/** 조건이 참이 될 때까지 기다린다. 10초 안에 되지 않으면 `what` 으로 실패한다. */
async function waitUntil(
	page: Page,
	check: () => boolean,
	what: string,
): Promise<void> {
	const until = Date.now() + 10_000;
	while (!check()) {
		expect(Date.now() < until, what);
		await page.waitForTimeout(100);
	}
}

/** 버튼이 한 순간이 아니라 계속 꺼져 있는지 본다. 갱신되기 전의 한 순간은 건너뛴다. */
async function staysDisabled(page: Page, button: Locator): Promise<boolean> {
	await page.waitForTimeout(300);
	for (let i = 0; i < 10; i += 1) {
		if (!(await button.isDisabled())) return false;
		await page.waitForTimeout(150);
	}
	return true;
}

/** 하이드레이션이 끝나야 입력이 먹는다 — 내 정보 확인 문구가 사라질 때까지 기다린다. */
async function openPage(page: Page, url: string): Promise<void> {
	await page.goto(url);
	await page.waitForLoadState("networkidle");
}

async function fillAndPost(page: Page, body: string): Promise<void> {
	await page.locator("#entry-body").fill(body);
	await page.locator(SUBMIT).click();
}

function errorBody(code: string, details?: Record<string, unknown>): string {
	return JSON.stringify({
		error: { code, message: code, ...(details && { details }) },
	});
}

/** 작성(POST)만 가로채고 조회는 실제로 보낸다. */
async function answerPosts(
	page: Page,
	status: number,
	body: string,
): Promise<void> {
	await page.route(ENTRIES_URL, (route) =>
		route.request().method() === "POST"
			? route.fulfill({ status, contentType: "application/json", body })
			: route.fallback(),
	);
}

async function postAndReload(page: Page, base: string): Promise<void> {
	const body = `검증 글 ${Date.now()}`;
	const card = page.locator("article.entry", { hasText: body });
	await openPage(page, `${base}/ko/guestbook`);
	await fillAndPost(page, body);
	await shown(page, "글을 남겼습니다");
	expect((await card.count()) === 1, "보낸 직후 카드가 하나가 아니다");
	// 읽기 모델은 최대 10초 기다린다. 새로고침 뒤에는 조회 결과만 남는다.
	const until = Date.now() + 10_000;
	do {
		await openPage(page, `${base}/ko/guestbook`);
	} while ((await card.count()) === 0 && Date.now() < until);
	expect((await card.count()) === 1, "새로고침 뒤 카드가 하나가 아니다");
}

async function rejectedPosts(page: Page, base: string): Promise<void> {
	const cases = [
		[429, errorBody("rate_limited", { retryAfterSeconds: 30 }), "너무 자주"],
		[
			400,
			errorBody("invalid_display_name", { rule: "invisible" }),
			"보이지 않는 문자",
		],
	] as const;
	for (const [status, body, message] of cases) {
		await page.unrouteAll();
		await answerPosts(page, status, body);
		await openPage(page, `${base}/ko/guestbook`);
		await fillAndPost(page, "거절될 글");
		await shown(page, message);
		if (status === 429) {
			const submit = page.locator(SUBMIT);
			expect(await submit.isDisabled(), "429 뒤에 버튼이 켜져 있다");
			expect(
				(await submit.innerText()).includes("초 뒤에"),
				"429 뒤에 남은 초가 없다",
			);
		}
		expect(
			(await page.locator(".entry-pending").count()) === 0,
			`${status} 뒤에 임시 카드가 남았다`,
		);
	}
}

/** `/api/me` 를 도중에 바꿀 수 있게 가로챈다. */
async function switchableMe(
	page: Page,
	first: unknown,
): Promise<(next: unknown) => void> {
	let me = first;
	await page.route("**/api/me", (route) =>
		route.fulfill({
			contentType: "application/json",
			body: JSON.stringify(me),
		}),
	);
	return (next) => {
		me = next;
	};
}

async function lockAndUnlock(page: Page, base: string): Promise<void> {
	await page.clock.install();
	const become = await switchableMe(page, ME_ANONYMOUS);
	await answerPosts(
		page,
		503,
		errorBody("write_locked", { reason: "점검 시험" }),
	);
	await openPage(page, `${base}/ko/guestbook`);
	become({ ...ME_ANONYMOUS, writeLocked: true, writeLockReason: "점검 시험" });
	await fillAndPost(page, "잠긴 글");
	await shown(page, "점검 시험");
	const submit = page.locator(SUBMIT);
	expect(await submit.isDisabled(), "잠금 중에 버튼이 켜져 있다");
	await page.waitForLoadState("networkidle");
	become(ME_ANONYMOUS);
	await page.clock.fastForward(61_000);
	await page
		.getByText("점검 시험")
		.waitFor({ state: "detached", timeout: 10_000 });
	expect(await submit.isEnabled(), "잠금이 풀려도 버튼이 꺼져 있다");
}

async function signedOutPost(page: Page, base: string): Promise<void> {
	const become = await switchableMe(page, ME_SIGNED_IN);
	let posts = 0;
	await page.route(ENTRIES_URL, (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		posts += 1;
		return route.fulfill({
			status: 401,
			contentType: "application/json",
			body: errorBody("session_required"),
		});
	});
	await openPage(page, `${base}/ko/guestbook`);
	await shown(page, ME_SIGNED_IN.displayName);
	become(ME_ANONYMOUS);
	await fillAndPost(page, "로그인이 끝난 글");
	await shown(page, "다시 남기면 손님 글이 됩니다");
	expect(posts === 1, `확인 없이 ${posts}번 보냈다`);
}

/** 결과를 모르는 채 401 을 받으면 같은 글 다시 보내기를 권하지 않는다. */
async function unknownThenSignedOut(page: Page, base: string): Promise<void> {
	let posts = 0;
	await page.route(ENTRIES_URL, (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		posts += 1;
		return posts === 1
			? route.abort()
			: route.fulfill({
					status: 401,
					contentType: "application/json",
					body: errorBody("session_required"),
				});
	});
	await openPage(page, `${base}/ko/guestbook`);
	await fillAndPost(page, "결과를 모를 글");
	const resend = page.getByRole("button", { name: "같은 글 다시 보내기" });
	await resend.click();
	await shown(page, "세션이 바뀌어 다시 보낼 수 없습니다");
	expect((await resend.count()) === 0, "다시 보내기가 남아 있다");
	expect(
		(await page.getByRole("button", { name: "새로 쓰기" }).count()) === 1,
		"새로 쓰기가 없다",
	);
}

/** 결과를 모르는 채 로그아웃되면 다시 보내기가 손님 글을 만들지 않는다. 401 이 아니라 201 이 올 수 있는 상황이다. */
async function unknownThenIdentityChanged(
	page: Page,
	base: string,
): Promise<void> {
	const become = await switchableMe(page, ME_SIGNED_IN);
	let posts = 0;
	await page.route(ENTRIES_URL, (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		posts += 1;
		return route.abort();
	});
	await openPage(page, `${base}/ko/guestbook`);
	await shown(page, ME_SIGNED_IN.displayName);
	await fillAndPost(page, "신분이 바뀔 글");
	const resend = page.getByRole("button", { name: "같은 글 다시 보내기" });
	await resend.waitFor({ timeout: 10_000 });
	// 화면은 아직 옛 신분이다. 다시 보내기가 직접 확인해야 한다.
	become(ME_ANONYMOUS);
	await resend.click();
	await shown(page, "세션이 바뀌어 다시 보낼 수 없습니다");
	expect((await resend.count()) === 0, "다시 보내기가 남아 있다");
	expect(posts === 1, `신분이 바뀐 뒤 ${posts}번 보냈다`);
}

/** 전송을 기다리는 동안 내 정보가 익명으로 바뀌면 401 뒤에도 손님 글로 다시 보내지 않는다. */
async function signedOutWhilePending(page: Page, base: string): Promise<void> {
	const become = await switchableMe(page, ME_SIGNED_IN);
	await page.route("**/api/me/profile", (route) =>
		route.fulfill({ contentType: "application/json", body: "{}" }),
	);
	const held: { route?: Route } = {};
	let posts = 0;
	await page.route(ENTRIES_URL, (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		posts += 1;
		if (posts === 1) {
			// 첫 전송의 응답을 붙잡아 둔다.
			held.route = route;
			return undefined;
		}
		return route.fulfill({
			status: 401,
			contentType: "application/json",
			body: errorBody("session_required"),
		});
	});
	await openPage(page, `${base}/ko/guestbook`);
	await shown(page, ME_SIGNED_IN.displayName);
	await fillAndPost(page, "보내는 중 신분이 바뀐 글");
	await waitUntil(
		page,
		() => held.route !== undefined,
		"전송이 붙잡히지 않았다",
	);
	// 붙잡힌 채 내 정보를 익명으로 다시 읽게 한다. 이름 저장의 성공 뒤 재조회가 그 역할을 한다.
	become(ME_ANONYMOUS);
	await page.getByRole("button", { name: "이름 변경" }).click();
	await page.getByRole("button", { name: "저장" }).click();
	await page
		.locator("dialog[open]")
		.waitFor({ state: "detached", timeout: 10_000 });
	const pending = held.route;
	expect(pending !== undefined, "붙잡은 전송이 없다");
	await pending?.fulfill({
		status: 401,
		contentType: "application/json",
		body: errorBody("session_required"),
	});
	await shown(page, "다시 남기면 손님 글이 됩니다");
	expect(posts === 1, `확인 없이 ${posts}번 보냈다`);
}

/** 결과를 모르는 채 다시 보내기가 429 를 받으면 "새로 쓰기"도 대기 창 동안 잠긴다. */
async function restartWhileLimited(page: Page, base: string): Promise<void> {
	let posts = 0;
	await page.route(ENTRIES_URL, (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		posts += 1;
		return posts === 1
			? route.fulfill({
					status: 503,
					contentType: "application/json",
					body: errorBody("internal_error"),
				})
			: route.fulfill({
					status: 429,
					contentType: "application/json",
					body: errorBody("rate_limited", { retryAfterSeconds: 30 }),
				});
	});
	await openPage(page, `${base}/ko/guestbook`);
	await fillAndPost(page, "대기 중 새로 쓰기 글");
	await page.getByRole("button", { name: "같은 글 다시 보내기" }).click();
	await page
		.getByRole("button", { name: /초 뒤에 다시 보내기/ })
		.waitFor({ timeout: 10_000 });
	expect(posts === 2, `다시 보낸 횟수가 ${posts}번이다`);
	expect(
		await staysDisabled(page, page.getByRole("button", { name: "새로 쓰기" })),
		"429 대기 중에 새로 쓰기가 켜져 있다",
	);
	// 속성만 보면 onClick 의 가드를 지워도 통과한다. 키로 눌러 실제 동작을 본다.
	// click() 은 aria-disabled 가 풀릴 때까지 기다리므로 쓰지 않는다.
	const waiting = page.getByRole("button", { name: /초 뒤에 다시 보내기/ });
	await page.getByRole("button", { name: "새로 쓰기" }).focus();
	await page.keyboard.press("Enter");
	await page.waitForTimeout(200);
	expect((await waiting.count()) === 1, "429 대기 중에 새로 쓰기가 눌렸다");
	await waiting.focus();
	await page.keyboard.press("Enter");
	await page.waitForTimeout(200);
	expect(posts === 2, `429 대기 중에 다시 보냈다: ${posts}번`);
}

async function failedRefetch(page: Page, base: string): Promise<void> {
	// 첫 목록은 서버가 그리므로 브라우저의 재조회만 실패한다.
	await page.route(ENTRIES_URL, (route) =>
		route.fulfill({ status: 503, body: "" }),
	);
	await openPage(page, `${base}/ko/guestbook`);
	await shown(page, "새 글을 확인하지 못했습니다.");
	expect((await page.locator("article.entry").count()) > 0, "글이 사라졌다");
	await page.unrouteAll();
	await page.getByRole("button", { name: "다시 불러오기" }).click();
	await page
		.getByText("새 글을 확인하지 못했습니다.")
		.waitFor({ state: "detached", timeout: 10_000 });
}

async function droppedConnection(page: Page, base: string): Promise<void> {
	const keys: string[] = [];
	let reads = 0;
	await page.route(ENTRIES_URL, (route) => {
		if (route.request().method() === "GET") reads += 1;
		if (route.request().method() !== "POST") return route.fallback();
		keys.push(route.request().headers()["idempotency-key"] ?? "");
		return route.abort();
	});
	await openPage(page, `${base}/ko/guestbook`);
	const readsBefore = reads;
	await fillAndPost(page, "끊기는 글");
	const resend = page.getByRole("button", { name: "같은 글 다시 보내기" });
	await resend.waitFor({ timeout: 10_000 });
	// 결과를 모르게 되면 목록을 다시 읽는다. 안내대로 목록을 봐도 옛 목록이면 안 된다.
	await waitUntil(
		page,
		() => reads > readsBefore,
		"결과 불명 뒤 목록을 다시 읽지 않았다",
	);
	const body = page.locator("#entry-body");
	expect(
		(await body.getAttribute("readonly")) !== null,
		"입력이 잠기지 않았다",
	);
	await resend.click();
	await resend.waitFor({ timeout: 10_000 });
	expect(keys.length === 2 && keys[0] === keys[1], "다시 보낸 키가 다르다");
	await page.getByRole("button", { name: "새로 쓰기" }).click();
	await shown(page, "앞서 보낸 글이 저장됐을 수 있습니다");
	await fillAndPost(page, "고친 글");
	await resend.waitFor({ timeout: 10_000 });
	expect(keys.length === 3 && keys[2] !== keys[0], "고친 글의 키가 같다");
}

async function renameDialog(page: Page, base: string): Promise<void> {
	await interceptMe(page, ME_SIGNED_IN);
	let calls = 0;
	await page.route("**/api/me/profile", (route) => {
		calls += 1;
		return calls === 1
			? route.fulfill({
					status: 400,
					contentType: "application/json",
					body: errorBody("invalid_display_name", { rule: "invisible" }),
				})
			: route.fulfill({ contentType: "application/json", body: "{}" });
	});
	await openPage(page, `${base}/ko`);
	await page.getByRole("button", { name: "이름 변경" }).click();
	const save = page.getByRole("button", { name: "저장" });
	await save.click();
	await shown(page, "보이지 않는 문자");
	await save.click();
	await page
		.locator("dialog[open]")
		.waitFor({ state: "detached", timeout: 10_000 });
}

async function renameRateLimit(page: Page, base: string): Promise<void> {
	await interceptMe(page, ME_SIGNED_IN);
	await page.route("**/api/me/profile", (route) =>
		route.fulfill({
			status: 429,
			contentType: "application/json",
			body: errorBody("rate_limited", { retryAfterSeconds: 30 }),
		}),
	);
	await openPage(page, `${base}/ko`);
	await page.getByRole("button", { name: "이름 변경" }).click();
	await page.getByRole("button", { name: "저장" }).click();
	const save = page.locator('dialog[open] button[type="submit"]');
	await shown(page, "초 뒤에 저장");
	expect(await save.isDisabled(), "429 뒤에 저장이 켜져 있다");
	const alert = await page.locator("#profile-error").innerText();
	expect(!/\d/.test(alert), `알림에 남은 초가 있다: ${alert}`);
	// 닫았다 다시 열어도 대기 창이 남아 있으면 저장은 계속 잠겨 있어야 한다.
	await page
		.locator("dialog[open]")
		.getByRole("button", { name: "닫기" })
		.click();
	await page.getByRole("button", { name: "이름 변경" }).click();
	expect(await staysDisabled(page, save), "닫았다 다시 열자 429 대기가 풀렸다");
}

async function directionIsolation(page: Page, base: string): Promise<void> {
	const at = new Date().toISOString();
	await page.route(ENTRIES_URL, (route) =>
		route.fulfill({
			contentType: "application/json",
			body: JSON.stringify({
				items: [
					{
						id: "ffffffff-0000-7000-8000-000000000000",
						displayName: "abc\u202E",
						body: "방향 제어 이름",
						authorKind: "anonymous",
						isMine: false,
						createdAt: at,
					},
				],
				nextCursor: null,
			}),
		}),
	);
	await openPage(page, `${base}/ko/guestbook`);
	const card = page.locator("article.entry", { hasText: "방향 제어 이름" });
	const name = await card.locator("bdi").boundingBox();
	const kind = await card.getByText("손님", { exact: true }).boundingBox();
	expect(
		name !== null && kind !== null && kind.x >= name.x + name.width,
		"작성자 종류가 이름 오른쪽에 있지 않다",
	);
}

async function preferences(page: Page, base: string): Promise<void> {
	await openPage(page, `${base}/ko`);
	await page
		.locator('input[name="theme"][value="dark"]')
		.check({ force: true });
	await page.reload();
	expect(
		(await page.locator("html").getAttribute("data-theme")) === "dark",
		"다크가 유지되지 않았다",
	);
	await page.getByRole("link", { name: "English" }).click();
	await page.waitForURL(`${base}/en`);
	await openPage(page, `${base}/`);
	expect(page.url() === `${base}/en`, `/ 재방문이 ${page.url()}`);
}

async function cleanPages(page: Page, base: string): Promise<void> {
	const violations = countCspViolations(page);
	let errors = 0;
	page.on("pageerror", () => {
		errors += 1;
	});
	for (const path of [
		"/ko",
		"/en",
		"/ko/guestbook",
		"/en/privacy",
		"/ko/none",
	]) {
		await openPage(page, `${base}${path}`);
		expect(
			violations() === 0 && errors === 0,
			`${path}: CSP 위반 ${violations()}건, 페이지 예외 ${errors}건`,
		);
	}
}

async function skewedClock(page: Page, base: string): Promise<void> {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.clock.setFixedTime(new Date(Date.now() + 600_000));
	await openPage(page, `${base}/ko/guestbook`);
	expect((await page.locator("article.entry").count()) > 0, "글이 없다");
	expect(errors.length === 0, `페이지 예외: ${errors[0]}`);
}

async function axeViolations(page: Page): Promise<string[]> {
	const path = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
	await page.evaluate(await Bun.file(path).text());
	return page.evaluate(async (tags) => {
		const { axe } = globalThis as unknown as {
			axe: {
				run(options: unknown): Promise<{
					violations: { id: string; nodes: { target: string[] }[] }[];
				}>;
			};
		};
		const result = await axe.run({ runOnly: { type: "tag", values: tags } });
		return result.violations.map(
			(found) => `${found.id} ${found.nodes[0]?.target.join(" ")}`,
		);
	}, AXE_TAGS);
}

const AXE_SCREENS: readonly (readonly [
	string,
	(page: Page, base: string) => Promise<void>,
])[] = [
	["홈", (page, base) => openPage(page, `${base}/ko`)],
	["방명록", (page, base) => openPage(page, `${base}/ko/guestbook`)],
	[
		"입력 오류",
		async (page, base) => {
			await openPage(page, `${base}/ko/guestbook`);
			await page.locator(SUBMIT).click();
			await shown(page, "내용을 입력해 주세요.");
		},
	],
	[
		"이름 변경",
		async (page, base) => {
			await interceptMe(page, ME_SIGNED_IN);
			await openPage(page, `${base}/ko`);
			await page.getByRole("button", { name: "이름 변경" }).click();
		},
	],
	["privacy", (page, base) => openPage(page, `${base}/ko/privacy`)],
	["없는 페이지", (page, base) => openPage(page, `${base}/ko/none`)],
];

async function focused(page: Page, selector: string): Promise<boolean> {
	return (await page.locator(`${selector}:focus`).count()) === 1;
}

async function tabTo(page: Page, selector: string): Promise<void> {
	for (let i = 0; i < TAB_LIMIT; i += 1) {
		await page.keyboard.press("Tab");
		if (await focused(page, selector)) return;
	}
	throw new Error(`Tab 으로 닿지 않는다: ${selector}`);
}

async function keyboardOnly(page: Page, base: string): Promise<void> {
	await openPage(page, `${base}/ko/guestbook`);
	await page.keyboard.press("Tab");
	expect(await focused(page, "a.skip"), "첫 Tab 이 건너뛰기 링크가 아니다");
	await page.keyboard.press("Enter");
	expect(await focused(page, "#main"), "본문으로 가지 않았다");
	await tabTo(page, "#entry-body");
	await page.keyboard.type(`키보드로 남긴 글 ${Date.now()}`);
	await tabTo(page, SUBMIT);
	await page.keyboard.press("Enter");
	await shown(page, "글을 남겼습니다");
	await openPage(page, `${base}/ko/guestbook`);
	await tabTo(page, 'a[hreflang="en"]');
	await page.keyboard.press("Enter");
	await page.waitForURL(`${base}/en/guestbook`);
}

async function keyboardDialog(page: Page, base: string): Promise<void> {
	await interceptMe(page, ME_SIGNED_IN);
	await openPage(page, `${base}/ko`);
	const open = page.getByRole("button", { name: "이름 변경" });
	await open.waitFor();
	await tabTo(page, ".auth-menu > button:first-of-type");
	await page.keyboard.press("Enter");
	expect(
		(await page.locator("dialog[open] :focus").count()) === 1,
		"포커스가 대화상자 안에 없다",
	);
	await page.keyboard.press("Escape");
	expect(
		(await open.and(page.locator(":focus")).count()) === 1,
		"닫은 뒤 포커스가 버튼으로 돌아오지 않았다",
	);
}

/** 서버가 거절한 칸을 고치면 그 칸의 표시가 풀리고, 초점은 버튼에 남는다. */
async function fixAfterRejection(page: Page, base: string): Promise<void> {
	const until = (selector: string) =>
		page.waitForSelector(selector, { state: "attached", timeout: 10_000 });
	await answerPosts(
		page,
		400,
		errorBody("invalid_display_name", { rule: "invisible" }),
	);
	await openPage(page, `${base}/ko/guestbook`);
	await page.locator("#entry-name").fill("a");
	await fillAndPost(page, "거절될 글");
	await shown(page, "보이지 않는 문자");
	expect(await focused(page, SUBMIT), "거절 뒤 초점이 제출 버튼에 없다");
	await until('#entry-name[aria-invalid="true"]');
	await page.locator("#entry-name").fill("테스트이름");
	await until('#entry-name[aria-invalid="false"]');
	await until("#entry-name-error:empty");

	await page.unrouteAll();
	await answerPosts(page, 400, errorBody("validation_failed"));
	await page.locator(SUBMIT).click();
	await until('#entry-body[aria-invalid="true"]');
	await page.locator("#entry-body").fill("고친 글");
	await until('#entry-body[aria-invalid="false"]');
	await until("#entry-body-error:empty");

	await page.locator("#entry-body").fill("가".repeat(510));
	await shown(page, "글자 수 제한을 넘었습니다.");
	await until("#entry-body-count.err");
	await until('#entry-body[aria-invalid="true"]');
	await page.locator("#entry-body").fill("가".repeat(500));
	await until('#entry-body[aria-invalid="false"]');
	await until("#entry-body-count:not(.err)");
}

/** 버튼이 교체되거나 잠겨도 초점이 폼 안에 남는다. */
async function focusKept(page: Page, base: string): Promise<void> {
	const held: Route[] = [];
	let posts = 0;
	await page.route(ENTRIES_URL, (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		posts += 1;
		if (posts === 1) return route.abort();
		held.push(route);
		return undefined;
	});
	await openPage(page, `${base}/ko/guestbook`);
	await fillAndPost(page, "끊기는 글");
	const resend = page.getByRole("button", { name: "같은 글 다시 보내기" });
	await resend.waitFor({ timeout: 10_000 });
	const isFocused = (button: Locator) =>
		button.evaluate((node) => node === node.ownerDocument.activeElement);
	await page.waitForTimeout(200);
	expect(await isFocused(resend), "결과 불명 뒤 초점이 다시 보내기에 없다");
	await resend.click();
	await waitUntil(page, () => held.length === 1, "다시 보내지 않았다");
	await page.waitForTimeout(200);
	expect(await focused(page, SUBMIT), "다시 보내는 중 초점이 제출 버튼에 없다");
	await held[0]?.abort();

	await page.unrouteAll();
	await interceptMe(page, ME_SIGNED_IN);
	await page.route("**/api/me/profile", (route) =>
		route.fulfill({
			status: 400,
			contentType: "application/json",
			body: errorBody("invalid_display_name", { rule: "invisible" }),
		}),
	);
	await openPage(page, `${base}/ko`);
	await page.getByRole("button", { name: "이름 변경" }).click();
	await page.getByRole("button", { name: "저장" }).click();
	await shown(page, "보이지 않는 문자");
	expect(
		await focused(page, 'dialog[open] button[type="submit"]'),
		"프로필 저장 거절 뒤 초점이 저장 버튼에 없다",
	);
}

/** 언어·테마 버튼과 본문의 왼쪽 위 좌표. */
async function headerPositions(page: Page): Promise<string> {
	const boxes: string[] = [];
	for (const selector of [
		".header-tools > :nth-child(1)",
		".header-tools > :nth-child(2)",
		"#main",
	]) {
		const box = await page.locator(selector).boundingBox();
		boxes.push(`${selector}=${box?.x},${box?.y}`);
	}
	return boxes.join(" ");
}

async function noShiftOnSignIn(page: Page, base: string): Promise<void> {
	for (const width of [500, 700, 1280]) {
		for (const me of [ME_ANONYMOUS, ME_SIGNED_IN]) {
			const gate = Promise.withResolvers<void>();
			await page.unrouteAll();
			await page.route("**/api/me", async (route) => {
				await gate.promise;
				await route.fulfill({
					contentType: "application/json",
					body: JSON.stringify(me),
				});
			});
			await page.setViewportSize({ width, height: VIEWPORT.height });
			await page.goto(`${base}/ko/guestbook`);
			await shown(page, "확인하는 중");
			const before = await headerPositions(page);
			gate.resolve();
			await page.locator(".auth-menu .user-name").waitFor({ timeout: 10_000 });
			const after = await headerPositions(page);
			expect(
				before === after,
				`${width}px ${me.kind} 위치가 밀렸다: ${before} → ${after}`,
			);
		}
	}
}

const TITLES = [
	["/ko", "portfolio"],
	["/ko/guestbook", "방명록 · portfolio"],
	["/en/guestbook", "Guestbook · portfolio"],
	["/ko/privacy", "개인정보 안내 · portfolio"],
	["/en/privacy", "Privacy notice · portfolio"],
	["/ko/no-such-page", "페이지를 찾을 수 없습니다 · portfolio"],
	["/en/no-such-page", "Page not found · portfolio"],
] as const;

async function addressesAndTitles(page: Page, base: string): Promise<void> {
	await openPage(page, `${base}/ko/v1.0`);
	await shown(page, "페이지를 찾을 수 없습니다");
	for (const href of ["/ko/v1.0", "/en/v1.0"]) {
		expect(
			(await page.locator(`.site-header a[href="${href}"]`).count()) === 1,
			`/ko/v1.0 의 언어 전환 링크에 ${href} 가 없다`,
		);
	}
	await openPage(page, `${base}/no-such-file.txt`);
	await shown(page, "페이지를 찾을 수 없습니다");
	expect(
		new URL(page.url()).pathname === "/ko/no-such-file.txt",
		`넘겨진 주소가 다르다: ${page.url()}`,
	);
	expect(
		(await page.locator('#main a[href="/ko"]').count()) === 1,
		"404 에 홈 링크가 없다",
	);
	expect(
		(await page.title()) === "페이지를 찾을 수 없습니다 · portfolio",
		`/no-such-file.txt 제목: ${await page.title()}`,
	);
	for (const [path, title] of TITLES) {
		await openPage(page, `${base}${path}`);
		const found = await page.title();
		expect(found === title, `${path} 제목: ${found}`);
	}
	await openPage(page, `${base}/en`);
	const name = await page.locator(".auth-menu .user-name").textContent();
	expect(/^Guest-[0-9a-f]{4}$/.test(name ?? ""), `영어 손님 이름: ${name}`);
}

async function scene(
	browser: Browser,
	id: string,
	run: (page: Page) => Promise<void>,
	options: BrowserContextOptions = {},
): Promise<BrowserRow> {
	const context = await browser.newContext({
		viewport: VIEWPORT,
		locale: "ko-KR",
		...options,
	});
	try {
		await run(await context.newPage());
		return { id, ok: true, detail: "통과" };
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		return { id, ok: false, detail };
	} finally {
		await context.close();
	}
}

async function guestbookScenes(
	browser: Browser,
	base: string,
): Promise<BrowserRow[]> {
	const scenes = [
		["글 작성과 새로고침", postAndReload],
		["작성 거절(429·400)", rejectedPosts],
		["쓰기 잠금과 해제", lockAndUnlock],
		["로그인이 끝난 작성", signedOutPost],
		["전송 중 로그인이 끝남", signedOutWhilePending],
		["결과 불명 뒤 401", unknownThenSignedOut],
		["결과 불명 뒤 신분 전환", unknownThenIdentityChanged],
		["재조회 실패", failedRefetch],
		["작성 연결 끊김", droppedConnection],
		["429 뒤 새로 쓰기 잠금", restartWhileLimited],
		["이름 변경", renameDialog],
		["이름 변경 속도 제한", renameRateLimit],
		["방향 제어 이름 격리", directionIsolation],
		["테마·언어 유지", preferences],
		["CSP·페이지 예외", cleanPages],
		["시계 어긋남", skewedClock],
		["키보드 작성·언어", keyboardOnly],
		["키보드 대화상자", keyboardDialog],
		["거절 뒤 고치기", fixAfterRejection],
		["결과 불명의 초점", focusKept],
		["로그인 확인 전후 위치", noShiftOnSignIn],
		["주소·제목·영어 이름", addressesAndTitles],
	] as const;
	const rows: BrowserRow[] = [];
	for (const [id, run] of scenes) {
		rows.push(await scene(browser, id, (page) => run(page, base)));
	}
	for (const colorScheme of ["light", "dark"] as const) {
		for (const [name, show] of AXE_SCREENS) {
			rows.push(
				await scene(
					browser,
					`axe ${name} ${colorScheme}`,
					async (page) => {
						await show(page, base);
						const found = await axeViolations(page);
						expect(found.length === 0, found.join(" / "));
					},
					{ colorScheme },
				),
			);
		}
	}
	return rows;
}

/** 실패해도 던지지 않고 행으로 돌려준다 — 보고서가 원인을 싣게 한다. */
export async function runBrowserChecks(base: string): Promise<BrowserRow[]> {
	const browser = await chromium.launch({ channel: "msedge", headless: true });
	const rows: BrowserRow[] = [];
	try {
		const open = async () => {
			const context = await browser.newContext({
				viewport: VIEWPORT,
				locale: "ko-KR",
			});
			return { context, page: await context.newPage() };
		};

		// ⓐ 가로채지 않은 실제 응답 — 익명이어야 하고 CSP 위반이 없어야 한다(R-13).
		{
			const { context, page } = await open();
			const violations = countCspViolations(page);
			await page.goto(`${base}/`);
			const missing = await allSeen(page, ["GitHub로 로그인"]);
			rows.push(
				row("ⓐ 실제 익명 홈", missing, `, 콘솔 CSP 위반 ${violations()}건`),
			);
			if (violations() > 0)
				rows.push({
					id: "ⓐ CSP",
					ok: false,
					detail: `콘솔 CSP 위반 ${violations()}건`,
				});
			await context.close();
		}
		// ⓑ 익명 + loginError
		{
			const { context, page } = await open();
			await page.goto(`${base}/?loginError=user_denied`);
			rows.push(
				row(
					"ⓑ 익명+loginError",
					await allSeen(page, [
						"GitHub 로그인을 취소했습니다.",
						"GitHub로 로그인",
					]),
				),
			);
			await context.close();
		}
		// ⓒ 로그인 고정 응답
		{
			const { context, page } = await open();
			await interceptMe(page, ME_SIGNED_IN);
			await page.goto(`${base}/`);
			rows.push(
				row(
					"ⓒ 로그인",
					await allSeen(page, ["로그아웃", ME_SIGNED_IN.displayName]),
				),
			);
			await context.close();
		}
		// ⓓ 429 + loginError — 오류 분기가 notice 도 함께 그린다.
		{
			const { context, page } = await open();
			await interceptMe(page, { error: "rate_limited" }, 429);
			await page.goto(`${base}/?loginError=state_mismatch`);
			rows.push(
				row(
					"ⓓ 429+loginError",
					await allSeen(page, [STATUS_UNKNOWN, LOGIN_FAILED]),
				),
			);
			await context.close();
		}
		rows.push(...(await guestbookScenes(browser, base)));
		rows.push({
			id: "R-12 관측",
			ok: true,
			detail: await observeApiaryCsp(base),
		});
	} catch (error) {
		rows.push({
			id: "browser",
			ok: false,
			detail: `실행 오류: ${error instanceof Error ? error.message : String(error)}`,
		});
	} finally {
		await browser.close();
	}
	return rows;
}
