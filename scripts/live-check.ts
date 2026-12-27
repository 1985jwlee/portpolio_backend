// live-check — 공개 주소에 요청을 보내 G3 기준 2·5 와 R3(라우팅·쿠키)·보안 헤더를 판정한다.
// 사용: `bun scripts/live-check.ts <기준 URL> [--cookie-name __Host-sid]` — 전부 통과하면 종료 0, 아니면 1. 결과는 JSON 으로 표준 출력에 낸다.
// 서버 안쪽 확인(컨테이너 healthy·종료 시간·자원 상한)은 하지 않는다. 쿠키 값·응답 본문은 출력하지 않는다(세션 토큰).

export type CheckResult = {
	readonly id: string;
	readonly ok: boolean;
	readonly detail: string;
};

export type NonceSample = {
	readonly csp: string | null;
	readonly html: string;
};

const NONCE_IN_CSP = /'nonce-([^']+)'/;

function result(
	id: string,
	problems: ReadonlyArray<string>,
	okDetail: string,
): CheckResult {
	return problems.length === 0
		? { id, ok: true, detail: okDetail }
		: { id, ok: false, detail: problems.join("; ") };
}

/** 모든 응답에 CSP·nonce 가 있고, nonce 가 응답마다 다르며, 각 HTML 의 모든 `<script` 가 그 응답의 nonce 를 가진다. */
export function checkNonce(samples: ReadonlyArray<NonceSample>): CheckResult {
	const problems: string[] = [];
	const seen = new Set<string>();
	if (samples.length === 0) problems.push("표본 없음");
	samples.forEach((sample, index) => {
		const nonce =
			sample.csp === null ? undefined : NONCE_IN_CSP.exec(sample.csp)?.[1];
		if (nonce === undefined) {
			problems.push(`#${index} CSP 또는 nonce 없음`);
			return;
		}
		if (seen.has(nonce)) problems.push(`#${index} nonce 중복`);
		seen.add(nonce);
		for (const tag of sample.html.match(/<script\b[^>]*>/g) ?? []) {
			if (!tag.includes(`nonce="${nonce}"`))
				problems.push(`#${index} nonce 없는 <script`);
		}
	});
	return result(
		"nonce",
		problems,
		`${samples.length}회 응답 nonce 전부 상이·모든 <script 에 nonce`,
	);
}

/** 세션 쿠키가 이름·Path=/·HttpOnly·SameSite=Lax·Secure 를 갖고 Domain 이 없다. */
export function checkSessionCookie(
	setCookie: string | null,
	expectedName: string,
): CheckResult {
	if (setCookie === null)
		return { id: "session-cookie", ok: false, detail: "Set-Cookie 없음" };
	const parts = setCookie.split(";").map((part) => part.trim());
	const attrs = parts.slice(1).map((part) => part.toLowerCase());
	const problems: string[] = [];
	if (!(parts[0] ?? "").startsWith(`${expectedName}=`))
		problems.push("쿠키 이름 불일치");
	if (!attrs.includes("path=/")) problems.push("Path=/ 없음");
	if (!attrs.includes("httponly")) problems.push("HttpOnly 없음");
	if (!attrs.includes("samesite=lax")) problems.push("SameSite=Lax 없음");
	if (!attrs.includes("secure")) problems.push("Secure 없음");
	if (attrs.some((attr) => attr.startsWith("domain=")))
		problems.push("Domain 이 있다");
	return result("session-cookie", problems, "속성 전부 충족");
}

const REQUIRED_HEADERS: ReadonlyArray<string> = [
	"strict-transport-security",
	"x-content-type-options",
	"referrer-policy",
	"permissions-policy",
	"cross-origin-opener-policy",
	"x-frame-options",
];

/** nginx 가 붙이는 정적 보안 헤더가 전부 있다. */
export function checkSecurityHeaders(headers: Headers): CheckResult {
	const missing = REQUIRED_HEADERS.filter((name) => headers.get(name) === null);
	return result(
		"security-headers",
		missing.map((name) => `${name} 없음`),
		"정적 보안 헤더 전부 존재",
	);
}

/** `/` 는 같은 출처의 `/ko` 나 `/en` 으로 307 이어야 한다. */
export function checkRootRedirect(
	status: number,
	location: string | null,
	base: URL,
): CheckResult {
	const problems: string[] = [];
	if (status !== 307) problems.push(`/ 상태 ${status}`);
	const target = location === null ? undefined : new URL(location, base);
	if (
		target?.origin !== base.origin ||
		!["/ko", "/en"].includes(target.pathname)
	)
		problems.push(`Location ${location ?? "없음"}`);
	return result("root-redirect", problems, `/ 307 → ${target?.pathname}`);
}

const TIMEOUT_MS = 10_000;
const NONCE_SAMPLES = 10;

async function get(url: URL): Promise<Response> {
	return fetch(url, {
		redirect: "manual",
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
}

async function guarded(
	id: string,
	run: () => Promise<CheckResult>,
): Promise<CheckResult> {
	try {
		return await run();
	} catch (error) {
		return {
			id,
			ok: false,
			detail: `요청 실패: ${error instanceof Error ? error.message : String(error)}`,
		};
	}
}

async function checkRoot(base: URL): Promise<ReadonlyArray<CheckResult>> {
	const samples: NonceSample[] = [];
	let firstHeaders: Headers | undefined;
	let cacheProblem = false;
	for (let i = 0; i < NONCE_SAMPLES; i += 1) {
		const response = await get(new URL("/ko", base));
		firstHeaders ??= response.headers;
		if (
			response.headers.get("x-nextjs-cache") !== null ||
			/s-maxage/i.test(response.headers.get("cache-control") ?? "")
		) {
			cacheProblem = true;
		}
		samples.push({
			csp: response.headers.get("content-security-policy"),
			html: await response.text(),
		});
	}
	const ssr = samples.every((sample) => sample.html.includes("portpolio"));
	return [
		checkNonce(samples),
		{ id: "ssr", ok: ssr, detail: ssr ? "SSR 문구 포함" : "SSR 문구 없음" },
		{
			id: "no-page-cache",
			ok: !cacheProblem,
			detail: cacheProblem
				? "x-nextjs-cache 또는 s-maxage 가 있다"
				: "페이지 캐시 헤더 없음",
		},
		...(firstHeaders === undefined ? [] : [checkSecurityHeaders(firstHeaders)]),
	];
}

async function checkMe(base: URL, cookieName: string): Promise<CheckResult> {
	const response = await get(new URL("/api/me", base));
	if (response.status !== 200)
		return { id: "api-me", ok: false, detail: `상태 ${response.status}` };
	const body: unknown = await response.json();
	const kind =
		typeof body === "object" && body !== null
			? (body as { kind?: unknown }).kind
			: undefined;
	if (kind !== "anonymous")
		return { id: "api-me", ok: false, detail: "kind 가 anonymous 가 아니다" };
	return checkSessionCookie(response.headers.get("set-cookie"), cookieName);
}

async function checkInternalBlocked(base: URL): Promise<CheckResult> {
	const response = await get(new URL("/healthz", base));
	const ok = response.status === 404;
	return {
		id: "internal-blocked",
		ok,
		detail: `/healthz 상태 ${response.status}`,
	};
}

export async function main(argv: ReadonlyArray<string>): Promise<number> {
	const base = argv[0];
	if (base === undefined || base.startsWith("--")) {
		console.error(
			"사용법: bun scripts/live-check.ts <기준 URL> [--cookie-name __Host-sid]",
		);
		return 2;
	}
	const nameAt = argv.indexOf("--cookie-name");
	const cookieName =
		nameAt >= 0 ? (argv[nameAt + 1] ?? "__Host-sid") : "__Host-sid";
	const url = new URL(base);
	const rootResults = await checkRoot(url).catch((error: unknown) => [
		{
			id: "root",
			ok: false,
			detail: `요청 실패: ${error instanceof Error ? error.message : String(error)}`,
		},
	]);
	const results = [
		...rootResults,
		await guarded("root-redirect", async () => {
			const response = await get(new URL("/", url));
			return checkRootRedirect(
				response.status,
				response.headers.get("location"),
				url,
			);
		}),
		await guarded("api-me", () => checkMe(url, cookieName)),
		await guarded("internal-blocked", () => checkInternalBlocked(url)),
	];
	console.log(
		JSON.stringify(
			{ base: url.origin, ok: results.every((r) => r.ok), results },
			null,
			2,
		),
	);
	return results.every((r) => r.ok) ? 0 : 1;
}

if (import.meta.main) {
	process.exit(await main(process.argv.slice(2)));
}
