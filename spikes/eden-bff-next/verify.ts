// api 와 next start 를 띄우고 실제 브라우저(Edge)로 누른다. 먼저 `bun run build`.
import { chromium } from "playwright-core";

const WEB = "http://127.0.0.1:4100";
const spawn = (cmd: string[], cwd: string) =>
	Bun.spawn(cmd, { cwd, stdout: "ignore", stderr: "inherit" });
const api = spawn(["bun", "api/server.ts"], import.meta.dir);
const web = spawn(
	["bun", "../node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4100"],
	`${import.meta.dir}/web`,
);
let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
	if (!ok) failed++;
	console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
};

try {
	for (let i = 0; i < 60; i++) {
		if (await fetch(WEB).then((r) => r.ok, () => false)) break;
		await Bun.sleep(500);
	}
	const browser = await chromium.launch({ channel: "msedge", headless: true });
	const context = await browser.newContext();
	const page = await context.newPage();
	const calls: string[] = [];
	const errors: string[] = [];
	page.on("request", (r) => {
		if (r.url().includes("/api/")) calls.push(`${r.method()} ${r.url()}`);
	});
	page.on("pageerror", (e) => errors.push(e.message));
	const text = async (id: string, expected: string) => {
		try {
			await page.locator(`#${id}`, { hasText: expected }).waitFor({ timeout: 5_000 });
			check(`#${id} = ${expected}`, true);
		} catch {
			check(`#${id} = ${expected}`, false, await page.locator(`#${id}`).innerText());
		}
	};

	await page.goto(WEB);
	await text("ssr", "ssr 429");
	await text("ssr-date", "ssr date string");
	await text("me", "anonymous:익명");
	await text("date", "string");
	const sid = (await context.cookies()).find((c) => c.name === "sid");
	check("BFF 를 거친 Set-Cookie 가 브라우저에 저장(HttpOnly)", sid?.httpOnly === true);
	await page.click("#rename");
	await text("log", "rename 200");
	await text("me", "user:재우");
	await page.click("#logout");
	await text("log", "logout 200");
	await text("me", "anonymous:익명");
	await page.click("#limited");
	await text("log", "limited 429 7 5/0/60");
	check("브라우저의 api 호출은 전부 web 출처", calls.length > 0 && calls.every((c) => c.includes(WEB)), `${calls.length}건`);
	for (const c of new Set(calls)) console.log(`  ${c}`);
	check("페이지 오류 없음", errors.length === 0, errors.join(" / "));

	const forged = await fetch(`${WEB}/api/me/profile`, {
		method: "PUT",
		headers: { "content-type": "application/json", origin: "https://evil.invalid", "idempotency-key": "k" },
		body: JSON.stringify({ displayName: "xx" }),
	});
	check("다른 Origin 은 BFF 를 거쳐도 403", forged.status === 403, `${forged.status}`);

	// 상류가 죽은 경우: 마지막 값은 남고, 새로 연 화면은 loading 에 머물지 않는다.
	await page.click("#rename");
	await text("me", "user:재우");
	api.kill();
	await api.exited;
	await page.click("#rename");
	await text("log", "rename 503");
	await text("me", "user:재우");
	await page.reload();
	await text("me", "anonymous:");
	const down = await fetch(`${WEB}/api/me`);
	const body = await down.text();
	check("상류 장애에 BFF 가 503 unavailable", down.status === 503 && body.includes('"code":"unavailable"'), `${down.status}`);
	await browser.close();

	let hand = 0;
	for (const file of new Bun.Glob("web/{hooks,components,lib}/*.{ts,tsx}").scanSync(import.meta.dir)) {
		hand += ((await Bun.file(`${import.meta.dir}/${file}`).text()).match(/\bfetch\s*\(/g) ?? []).length;
	}
	check("훅·컴포넌트·클라이언트에 fetch( 호출 0건", hand === 0, `${hand}건`);
} finally {
	web.kill();
	api.kill();
}
console.log(failed === 0 ? "결과: 통과" : `결과: 실패 ${failed}`);
process.exit(failed === 0 ? 0 : 1);
