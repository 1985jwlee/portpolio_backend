// browser — `browser` 단계: Edge 로 메뉴의 네 상태를 단언한다(확인 요구 Q5). 렌더 변화는 diff 로 증명되지 않으므로 화면으로 본다.
// ⓐ 실제 /api/me(익명) ⓑ 익명+loginError ⓒ 로그인 고정 응답 ⓓ 429+loginError(오류 분기의 notice, 17-8 ①).

import { chromium, type Page } from "playwright-core";
import {
	countCspViolations,
	interceptMe,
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
