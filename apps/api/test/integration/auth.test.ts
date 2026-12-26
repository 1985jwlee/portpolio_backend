// 로그아웃·프로필 통합 시험(L3) — 실제 Postgres 위에서 세션 행·멱등 키 행·응답 헤더를 본다. CI integration 잡(postgres:18)이 정본이다.
// 접속은 슈퍼유저다(다른 통합 시험과 같은 관례). GitHub 로그인 왕복은 외부 호출이라 identity 모듈 통합 시험(login.test.ts)이 본다.
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import { fileURLToPath } from "node:url";
import { ApiHarness } from "../support/api-harness.ts";
import { oauthTestConfig } from "../support/oauth-config.ts";
import { HOUR_MS, T0 } from "../support/session-guard-scenarios.ts";
import { adminUrl, ensureManagedRoles } from "./support.ts";

const SETUP_TIMEOUT_MS = 60_000;
const TEST_TIMEOUT_MS = 30_000;
// 띄워 둔 갱신이 끝나도록 기다리는 시간 — 정상이면 수 ms 안에 끝나므로 넉넉한 상한이다.
const TOUCH_GRACE_MS = 300;
const ORIGIN = "http://localhost:8080";
const KEY = "0192f3a4-7b1c-7def-8123-456789abcdef";
const USER_ID = "01900000-0000-7000-8000-0000000000aa";
const SESSION_ID = "01900000-0000-7000-8000-0000000000bb";
const RAW = "L".repeat(43);
const COOKIE_NAME = "__Host-sid";
const IDENTITY_MIGRATIONS = fileURLToPath(
	new URL("../../../../modules/identity/migrations", import.meta.url),
);
const EVENTS_MIGRATIONS = fileURLToPath(
	new URL("../../../../modules/events/migrations", import.meta.url),
);
const GUESTBOOK_MIGRATIONS = fileURLToPath(
	new URL("../../../../modules/guestbook/migrations", import.meta.url),
);
const ROLES_JSON = new URL(
	"../../../../packages/db/roles.json",
	import.meta.url,
);

setDefaultTimeout(TEST_TIMEOUT_MS);

const harness = new ApiHarness(adminUrl());
let sql: Bun.SQL;

beforeAll(async () => {
	await ensureManagedRoles();
	await harness.setup();
	const roles: unknown = JSON.parse(await Bun.file(ROLES_JSON).text());
	await harness.migrate({
		modules: [
			{ name: "events", folder: EVENTS_MIGRATIONS },
			{ name: "identity", folder: IDENTITY_MIGRATIONS },
			{ name: "guestbook", folder: GUESTBOOK_MIGRATIONS },
		],
		roles,
	});
	sql = new Bun.SQL(harness.db.url());
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
	await sql?.close();
	await harness.teardown();
});

beforeEach(async () => {
	await sql.unsafe(
		"truncate table identity.session, identity.user_account, identity.request_key, events.audit_log cascade",
	);
	harness.clock.set(T0);
});

const send = (
	method: string,
	path: string,
	headers: Record<string, string> = {},
	body?: string,
) =>
	harness.request(
		new Request(`http://localhost${path}`, {
			method,
			headers,
			...(body === undefined ? {} : { body }),
		}),
	);

const pairOf = (response: Response) =>
	(response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

/** 쓰기 요청의 기본 헤더 — 같은 출처·JSON. */
const writeHeaders = (cookie: string, extra: Record<string, string> = {}) => ({
	origin: ORIGIN,
	"content-type": "application/json",
	cookie,
	...extra,
});

/** 세션 행의 만료 시각(ms) — 행이 없으면 던진다. */
function expiresOf(rows: readonly Record<string, unknown>[]): number {
	const value = rows[0]?.expires_at;
	if (!(value instanceof Date)) {
		throw new Error("세션 행이 없다");
	}
	return value.getTime();
}

/**
 * 로그인 사용자와 그 세션 행을 직접 심는다(GitHub 왕복 없이). `lastSeenAt` 으로 갱신 대상 여부를 정한다.
 * 프로필을 쓰는 시험은 `userId` 를 서로 다르게 준다 — 속도 제한이 사용자별이고, `ApiRoot` 하나를 함께 쓰며 시계를 T0 로 되돌려 토큰이 보충되지 않는다.
 */
async function seedLoggedIn(
	lastSeenAt: Date = T0,
	githubId: number = 4242,
	userId: string = USER_ID,
): Promise<string> {
	const hash = new Bun.CryptoHasher("sha256").update(RAW).digest();
	await sql`insert into identity.user_account (id, github_id, login, display_name, created_at, last_login_at)
		values (${userId}, ${githubId}, 'octo', '기존이름', ${T0}, ${T0})`;
	await sql`insert into identity.session (id, token_hash, user_id, created_at, last_seen_at, expires_at)
		values (${SESSION_ID}, ${hash}, ${userId}, ${T0}, ${lastSeenAt}, ${new Date(T0.getTime() + 7 * 24 * HOUR_MS)})`;
	return `${COOKIE_NAME}=${RAW}`;
}

describe("POST /api/auth/logout (Postgres)", () => {
	test("A1 로그아웃하면 쿠키가 지워지고 세션 행은 남아 즉시 만료되며 같은 쿠키는 새 익명 세션을 받는다", async () => {
		const first = await send("GET", "/api/me");
		const cookie = pairOf(first);
		const out = await send("POST", "/api/auth/logout", writeHeaders(cookie));
		expect(out.status).toBe(200);
		expect(await out.json()).toEqual({});
		expect(out.headers.getSetCookie()).toHaveLength(1);
		expect(out.headers.get("set-cookie")).toContain(`${COOKIE_NAME}=;`);
		expect(out.headers.get("set-cookie")).toContain("Max-Age=0");

		const rows = await sql`select expires_at from identity.session`;
		expect(rows).toHaveLength(1);
		expect(expiresOf(rows)).toBe(T0.getTime());

		const again = await send("GET", "/api/me", { cookie });
		expect(again.status).toBe(200);
		expect(again.headers.get("set-cookie")).not.toBeNull();
		expect(pairOf(again)).not.toBe(cookie);
		expect(((await again.json()) as { kind: string }).kind).toBe("anonymous");
	});

	test("A2 로그아웃을 두 번 불러도 모두 200 {} 다", async () => {
		const cookie = pairOf(await send("GET", "/api/me"));
		for (let attempt = 0; attempt < 2; attempt += 1) {
			const out = await send("POST", "/api/auth/logout", writeHeaders(cookie));
			expect(out.status).toBe(200);
			expect(await out.json()).toEqual({});
		}
	});

	// 고정 시계라 갱신 now 와 만료 now 가 같다. 그래서 expireNow 의 last_seen_at = now 를 빼도 이 시험은 실패하지 않는다.
	// last_seen_at 회귀 가드는 modules/identity/test/support/session-store-contract.ts:311(메모리·Pg 양쪽 계약 스위트)다.
	test("A3 갱신 간격을 넘긴 세션을 로그아웃하면 띄운 갱신이 끝난 뒤에도 만료 상태다(종단 확인)", async () => {
		const cookie = await seedLoggedIn(new Date(T0.getTime() - 2 * HOUR_MS));
		const out = await send("POST", "/api/auth/logout", writeHeaders(cookie));
		expect(out.status).toBe(200);
		// 가드가 띄운 갱신이 끝날 때까지 기다린다.
		await Bun.sleep(TOUCH_GRACE_MS);
		const rows = await sql`select expires_at from identity.session`;
		expect(expiresOf(rows)).toBe(T0.getTime());
		const me = await send("GET", "/api/me", { cookie });
		expect(((await me.json()) as { kind: string }).kind).toBe("anonymous");
	});

	test("A4 Origin 이 다르면 403 이고 세션 행은 그대로다", async () => {
		const cookie = pairOf(await send("GET", "/api/me"));
		const out = await send(
			"POST",
			"/api/auth/logout",
			writeHeaders(cookie, { origin: "https://evil.example" }),
		);
		expect(out.status).toBe(403);
		const rows = await sql`select expires_at from identity.session`;
		expect(expiresOf(rows)).toBeGreaterThan(T0.getTime());
	});
});

describe("PUT /api/me/profile (Postgres)", () => {
	const put = (cookie: string, displayName: string, key: string = KEY) =>
		send(
			"PUT",
			"/api/me/profile",
			writeHeaders(cookie, { "idempotency-key": key }),
			JSON.stringify({ displayName }),
		);

	test("B1 같은 키 두 번은 같은 본문이고 둘째에 재생 헤더가 붙으며 사용자 행은 한 번만 바뀐다", async () => {
		const cookie = await seedLoggedIn(
			T0,
			4242,
			"01900000-0000-7000-8000-000000000b01",
		);
		const first = await put(cookie, "새이름");
		expect(first.status).toBe(200);
		const body = (await first.json()) as { me: { displayName: string } };
		expect(body.me.displayName).toBe("새이름");
		expect(first.headers.get("idempotency-replayed")).toBeNull();

		await sql`update identity.user_account set display_name = '직접바꿈'`;
		const second = await put(cookie, "새이름");
		expect(second.status).toBe(200);
		expect(await second.json()).toEqual(body);
		expect(second.headers.get("idempotency-replayed")).toBe("true");
		// 재생은 본문을 다시 실행하지 않는다 — 직접 바꾼 값이 덮이지 않는다.
		const rows = await sql`select display_name from identity.user_account`;
		expect(rows[0]?.display_name).toBe("직접바꿈");
		const keys = await sql`select 1 from identity.request_key`;
		expect(keys).toHaveLength(1);
	});

	test("B2 같은 키에 다른 본문은 422 다", async () => {
		const cookie = await seedLoggedIn(
			T0,
			4242,
			"01900000-0000-7000-8000-000000000b02",
		);
		expect((await put(cookie, "새이름")).status).toBe(200);
		const other = await put(cookie, "다른이름");
		expect(other.status).toBe(422);
	});

	test("B3 익명 세션은 401 login_required 이고 Origin 이 다르면 403 이다", async () => {
		const cookie = pairOf(await send("GET", "/api/me"));
		const anonymous = await put(cookie, "새이름");
		expect(anonymous.status).toBe(401);
		expect(
			((await anonymous.json()) as { error: { code: string } }).error.code,
		).toBe("login_required");
		const cross = await send(
			"PUT",
			"/api/me/profile",
			writeHeaders(cookie, {
				origin: "https://evil.example",
				"idempotency-key": KEY,
			}),
			JSON.stringify({ displayName: "새이름" }),
		);
		expect(cross.status).toBe(403);
	});

	test("B4 표시 이름이 1자나 21자면 400 이고 20자는 200 이다", async () => {
		const cookie = await seedLoggedIn(
			T0,
			4242,
			"01900000-0000-7000-8000-000000000b04",
		);
		for (const [name, key] of [
			["가", KEY],
			["가".repeat(21), "0192f3a4-7b1c-7def-8123-456789abcd01"],
		] as const) {
			const rejected = await put(cookie, name, key);
			expect(rejected.status).toBe(400);
			expect(
				((await rejected.json()) as { error: { details: unknown } }).error
					.details,
			).toEqual({ rule: "length" });
		}
		expect(
			(
				await put(
					cookie,
					"가".repeat(20),
					"0192f3a4-7b1c-7def-8123-456789abcd02",
				)
			).status,
		).toBe(200);
	});

	test("B5 조립된 api 는 같은 사용자의 4번째 프로필 요청을 429 로 거절한다", async () => {
		const cookie = await seedLoggedIn(
			T0,
			4242,
			"01900000-0000-7000-8000-000000000b05",
		);
		const statuses: number[] = [];
		for (let attempt = 0; attempt < 4; attempt += 1) {
			statuses.push((await put(cookie, "새이름")).status);
		}
		expect(statuses).toEqual([200, 200, 200, 429]);
	});
});

describe("GET /api/me — 관리자 허용목록 (Postgres)", () => {
	test("C1 허용목록 숫자 ID 의 사용자 행으로 로그인하면 GET /api/me 가 isAdmin true 다(Postgres)", async () => {
		const adminId = oauthTestConfig.ADMIN_GITHUB_IDS[0];
		const cookie = await seedLoggedIn(T0, adminId);
		const me = await send("GET", "/api/me", { cookie });
		expect(me.status).toBe(200);
		expect(((await me.json()) as { isAdmin: boolean }).isAdmin).toBe(true);
	});
});
