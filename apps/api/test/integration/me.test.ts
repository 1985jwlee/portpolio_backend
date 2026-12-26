// GET /api/me 통합 시험(L3) — 실제 Postgres 위에서 가드·쿠키·세션 행을 본다. CI integration 잡(postgres:18)이 정본이다.
// 이 파일이 보는 것: ① 가드 시나리오 스위트(C1~C6)를 실제 저장소로 ② 운영 쿠키 속성(I1) ③ 행 수·원문 부재 ④ 만료·갱신 ⑤ DB 중단 시 503.
// 접속은 슈퍼유저다(다른 통합 시험과 같은 관례) — 운영 역할의 권한 확인이 아니다.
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
import {
	DAY_MS,
	HOUR_MS,
	sessionGuardScenarios,
	T0,
} from "../support/session-guard-scenarios.ts";
import { adminUrl, ensureManagedRoles } from "./support.ts";

const SETUP_TIMEOUT_MS = 60_000;
const TEST_TIMEOUT_MS = 30_000;
// 떠 있는 갱신이 행에 반영되기를 기다리는 폴링 — 상한을 넘으면 갱신이 일어나지 않은 것이다.
const SETTLE_LIMIT_MS = 2_000;
const SETTLE_POLL_MS = 10;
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
	// TEST_DATABASE_URL 이 없으면 여기서 던져 파일 전체가 실패한다 — 건너뛰지 않는다.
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
	await sql.unsafe("truncate table identity.session cascade");
	harness.clock.set(T0);
});

const get = (cookie?: string) =>
	harness.request(
		new Request(
			"http://localhost/api/me",
			cookie === undefined ? undefined : { headers: { cookie } },
		),
	);

/** `Set-Cookie` 의 `이름=값` 부분(요청 `Cookie` 헤더로 돌려보낼 모양). */
function pairOf(response: Response): string {
	const header = response.headers.get("set-cookie") ?? "";
	return header.split(";")[0] ?? "";
}

/** 그 세션 행의 `last_seen_at` 이 `touchedAt` 이상이 될 때까지 기다린다. */
async function settleTouch(sessionId: string, touchedAt: Date): Promise<void> {
	const deadline = Date.now() + SETTLE_LIMIT_MS;
	while (Date.now() < deadline) {
		const rows =
			await sql`select last_seen_at from identity.session where id = ${sessionId}`;
		const seen = rows[0]?.last_seen_at as Date | undefined;
		if (seen !== undefined && seen.getTime() >= touchedAt.getTime()) {
			return;
		}
		await Bun.sleep(SETTLE_POLL_MS);
	}
	throw new Error(`갱신이 ${SETTLE_LIMIT_MS}ms 안에 행에 반영되지 않았다`);
}

sessionGuardScenarios("Postgres", async () => {
	await sql.unsafe("truncate table identity.session cascade");
	return {
		sessions: harness.root.ports.sessions,
		uow: harness.root.ports.uow,
		clock: harness.clock,
		ids: harness.ids,
		settleTouch,
	};
});

describe("GET /api/me (Postgres)", () => {
	test("I1 쿠키 없이 부르면 운영 속성의 쿠키를 내리고 세션 행 하나를 만든다", async () => {
		const response = await get();
		expect(response.status).toBe(200);
		expect(response.headers.get("x-trace-id")).not.toBeNull();
		const header = response.headers.get("set-cookie") ?? "";
		const [pair, ...attributes] = header.split("; ");
		expect(pair).toMatch(/^__Host-sid=[A-Za-z0-9_-]{43}$/u);
		expect([...attributes].sort()).toEqual(
			["HttpOnly", "Max-Age=604800", "Path=/", "SameSite=Lax", "Secure"].sort(),
		);
		const raw = (pair ?? "").split("=")[1] ?? "";

		const rows = await sql`select user_id, token_hash from identity.session`;
		expect(rows).toHaveLength(1);
		expect(rows[0]?.user_id).toBeNull();
		const expected = new Bun.CryptoHasher("sha256").update(raw).digest("hex");
		expect(Buffer.from(rows[0]?.token_hash as Uint8Array).toString("hex")).toBe(
			expected,
		);
		// 원문은 어느 열에도 없다.
		const dumped = await sql`select t::text as line from identity.session t`;
		expect(dumped[0]?.line as string).not.toContain(raw);
		// 발급 로그는 있고 원문은 없다.
		const logs = harness.logLines.join("\n");
		expect(logs).toContain("session issued");
		expect(logs).not.toContain(raw);
	});

	test("I2 같은 쿠키로 다시 부르면 쿠키를 내리지 않고 행이 늘지 않는다", async () => {
		const first = await get();
		const firstName = ((await first.json()) as { displayName: string })
			.displayName;
		const second = await get(pairOf(first));
		expect(second.status).toBe(200);
		expect(second.headers.get("set-cookie")).toBeNull();
		expect(((await second.json()) as { displayName: string }).displayName).toBe(
			firstName,
		);
		expect(await sql`select 1 from identity.session`).toHaveLength(1);
	});

	test("I3 만료 뒤 같은 쿠키는 새 쿠키와 새 행을 받는다", async () => {
		const first = await get();
		harness.clock.set(new Date(T0.getTime() + 7 * DAY_MS + 1));
		const next = await get(pairOf(first));
		expect(next.headers.get("set-cookie")).not.toBeNull();
		expect(next.headers.get("set-cookie")).not.toBe(
			first.headers.get("set-cookie"),
		);
		expect(await sql`select 1 from identity.session`).toHaveLength(2);
	});

	test("I5 갱신 간격이 지나면 같은 쿠키를 다시 내리고 행의 만료가 밀린다", async () => {
		const first = await get();
		const touchedAt = new Date(T0.getTime() + HOUR_MS);
		harness.clock.set(touchedAt);
		const renewed = await get(pairOf(first));
		expect(renewed.status).toBe(200);
		expect(renewed.headers.get("set-cookie")).toBe(
			first.headers.get("set-cookie"),
		);
		const rows = await sql`select id from identity.session`;
		const id = rows[0]?.id as string;
		await settleTouch(id, touchedAt);
		const after =
			await sql`select expires_at from identity.session where id = ${id}`;
		const expiresAt = after[0]?.expires_at as Date;
		expect(expiresAt.getTime()).toBe(touchedAt.getTime() + 7 * DAY_MS);
	});

	// 풀을 닫는 시험이라 이 파일의 마지막이어야 한다.
	test("I6 DB 가 닿지 않으면 503 이고 본문에 접속 주소가 없다", async () => {
		await harness.root.dbPool.pool.close(0);
		const response = await get();
		expect(response.status).toBe(503);
		const body = (await response.json()) as { error: { code: string } };
		expect(body.error.code).toBe("unavailable");
		expect(JSON.stringify(body)).not.toContain("postgres://");
	});
});
