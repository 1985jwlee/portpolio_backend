// POST·GET /api/entries 의 라우트 시험(L2, G13) — 실제 가드 체인·처리기·PostEntry·ListEntries 를 지나고 저장소만 대역이다.
import { describe, expect, test } from "bun:test";
import { MemoryRateLimiter } from "@pf/infra";
import { FakeClock, FakeIdGenerator } from "@pf/testkit";
import { composeGuestbook } from "../src/compose/guestbook-routes.ts";
import {
	composeIdentity,
	identitySettings,
} from "../src/compose/identity-routes.ts";
import { createApiApp } from "../src/compose/routes.ts";
import {
	fakeUser,
	InMemorySessions,
	InMemoryUow,
} from "./support/in-memory-sessions.ts";
import { oauthTestConfig } from "./support/oauth-config.ts";
import { checkOk, contextFor, T0 } from "./support/session-guard-scenarios.ts";
import { unusedIdentityPorts } from "./support/unused-ports.ts";

const ORIGIN = "http://localhost:8080";
const REQUEST_ID = "0192f3a4-7b1c-7def-8123-456789abcdef";

type Input = Parameters<typeof composeGuestbook>[0];
type Saved = {
	readonly displayName: string;
	readonly authorKind: () => string;
};

function rig() {
	const clock = new FakeClock(T0);
	const ids = new FakeIdGenerator();
	const uow = new InMemoryUow();
	const store = new InMemorySessions();
	const identity = composeIdentity({
		settings: identitySettings({
			...oauthTestConfig,
			SESSION_COOKIE_NAME: "sid",
			COOKIE_SECURE: false,
			SESSION_TTL_DAYS: 7,
		}),
		uow,
		sessions: store,
		...unusedIdentityPorts(),
		clock,
		ids,
		log: { info: () => {}, warn: () => {} },
	});
	const saved: Saved[] = [];
	const errors: { msg: string; fields: unknown }[] = [];
	const guestbook = composeGuestbook({
		uow,
		limiter: new MemoryRateLimiter(clock),
		idempotency: {
			claim: async () => ({ ok: true, value: { kind: "claimed" } }),
			complete: async () => undefined,
		} as unknown as Input["idempotency"],
		locks: {
			read: async () => ({ locked: false, reason: null }),
		} as unknown as Input["locks"],
		entries: {
			add: async (_tx: unknown, entry: Saved) => void saved.push(entry),
		} as unknown as Input["entries"],
		views: { page: async () => [] },
		outbox: { append: async () => undefined },
		ids,
		guard: identity.guard,
		publicOrigin: ORIGIN,
		sessionCookie: { secure: false, path: "/" },
		log: { error: (msg, fields) => void errors.push({ msg, fields }) },
	});
	const app = createApiApp({
		health: {} as never,
		requests: {
			recordFailure: () => undefined,
			recordRoute: () => undefined,
		} as never,
		traceId: () => REQUEST_ID,
		identity: () => identity.routes,
		guestbook: () => guestbook,
	});
	const cookie = async () => {
		const issued = await checkOk(identity.routes.sessionGuard, contextFor());
		return `sid=${issued.setCookie?.value.reveal()}`;
	};
	const post = (options: {
		cookie?: string;
		origin?: string;
		key?: string | null;
		body?: unknown;
	}) => {
		const {
			origin = ORIGIN,
			key = REQUEST_ID,
			body = { body: "안녕" },
		} = options;
		return app.handle(
			new Request("http://localhost/api/entries", {
				method: "POST",
				headers: {
					origin,
					"content-type": "application/json",
					...(key === null ? {} : { "idempotency-key": key }),
					...(options.cookie === undefined ? {} : { cookie: options.cookie }),
				},
				body: JSON.stringify(body),
			}),
		);
	};
	const list = (query = "", headers: Record<string, string> = {}) =>
		app.handle(
			new Request(`http://localhost/api/entries${query}`, { headers }),
		);
	return { clock, store, saved, errors, cookie, post, list };
}

const errorOf = async (response: Response) =>
	(
		(await response.json()) as {
			error: { code: string; details?: { rule?: string } };
		}
	).error;

describe("POST /api/entries — 체인과 이름 결정", () => {
	test("쿠키 없이는 401 이고 세션을 발급하지 않는다(D4)", async () => {
		const { post, store, saved } = rig();
		const response = await post({});
		expect(response.status).toBe(401);
		expect(response.headers.get("set-cookie")).toBeNull();
		expect(store.size).toBe(0);
		expect(saved).toHaveLength(0);
	});

	test("다른 출처는 403, 멱등 키가 없으면 400 이다", async () => {
		const { post, cookie, saved } = rig();
		const sid = await cookie();
		const cross = await post({ cookie: sid, origin: "https://evil.example" });
		expect(cross.status).toBe(403);
		expect((await post({ cookie: sid, key: null })).status).toBe(400);
		expect(saved).toHaveLength(0);
	});

	test("익명의 이름 규칙 위반은 rule 을 실은 400 이다", async () => {
		const { post, cookie, saved } = rig();
		const response = await post({
			cookie: await cookie(),
			body: { body: "안녕", displayName: "a" },
		});
		expect(response.status).toBe(400);
		const error = await errorOf(response);
		expect(error.code).toBe("invalid_display_name");
		expect(error.details?.rule).toBe("length");
		expect(saved).toHaveLength(0);
	});

	test("익명의 이름에 보이지 않는 문자가 있으면 rule 이 invisible 인 400 이다", async () => {
		const { post, cookie, saved } = rig();
		const response = await post({
			cookie: await cookie(),
			body: { body: "안녕", displayName: "ab\u202Ecd" },
		});
		expect(response.status).toBe(400);
		const error = await errorOf(response);
		expect(error.code).toBe("invalid_display_name");
		expect(error.details?.rule).toBe("invisible");
		expect(saved).toHaveLength(0);
	});

	test("익명은 요청한 이름을, 없으면 /api/me 의 이름을 쓰고 201 이다", async () => {
		const { post, cookie, saved } = rig();
		const sid = await cookie();
		const named = await post({
			cookie: sid,
			body: { body: "안녕", displayName: "지나가던" },
		});
		expect(named.status).toBe(201);
		expect(named.headers.get("cache-control")).toBe("no-store");
		expect(named.headers.get("content-type")).toBe("application/json");
		expect((await post({ cookie: sid })).status).toBe(201);
		expect(saved[0]?.displayName).toBe("지나가던");
		expect(saved[1]?.displayName).toMatch(/^손님-[0-9a-f]{4}$/u);
	});

	test("로그인 사용자의 displayName 은 검증하지도 쓰지도 않는다", async () => {
		const { post, cookie, store, saved } = rig();
		const sid = await cookie();
		store.loginAll(
			fakeUser({
				id: "01900000-0000-7000-8000-0000000000aa",
				githubId: 42n,
				login: "octo",
				displayName: "옥토캣",
			}),
		);
		const response = await post({
			cookie: sid,
			body: { body: "안녕", displayName: "a" },
		});
		expect(response.status).toBe(201);
		expect(saved[0]?.displayName).toBe("옥토캣");
		expect(saved[0]?.authorKind()).toBe("user");
	});
});

describe("GET /api/entries — 쿼리", () => {
	test("쿠키 없이 200 이고 세션을 발급하지 않는다", async () => {
		const { list, store } = rig();
		const response = await list("?limit=50");
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(response.headers.get("set-cookie")).toBeNull();
		expect(await response.json()).toEqual({ items: [], nextCursor: null });
		expect(store.size).toBe(0);
	});

	test("limit 0·51·문자·소수와 깨진 커서는 400 이다", async () => {
		const { list } = rig();
		for (const query of [
			"?limit=0",
			"?limit=51",
			"?limit=abc",
			"?limit=1.5",
			"?cursor=%21%21",
		]) {
			expect([query, (await list(query)).status]).toEqual([query, 400]);
		}
	});
});

describe("POST /api/entries — 속도 제한", () => {
	// 키를 바꾸지 않아도 된다 — 대역 저장소가 언제나 새로 선점한다.
	async function fill(
		post: ReturnType<typeof rig>["post"],
		sid: string,
		count: number,
	) {
		for (let i = 0; i < count; i += 1) {
			expect((await post({ cookie: sid })).status).toBe(201);
		}
	}

	test("세션 하나는 6번째가 429 이고 12초 뒤 1건, 시간 창은 30건 용량이다(G12)", async () => {
		const { post, cookie, clock } = rig();
		const sid = await cookie();
		await fill(post, sid, 5);
		const blocked = await post({ cookie: sid });
		expect(blocked.status).toBe(429);
		expect(blocked.headers.get("retry-after")).toBe("12");
		expect(blocked.headers.get("ratelimit-limit")).toBe("5");
		expect((await post({ cookie: await cookie() })).status).toBe(201);
		clock.advance(12_000);
		await fill(post, sid, 1);
		// 지금까지 6건. 12초마다 1건이면 분 창은 막지 않으므로 처음 막는 것은 시간 창이다.
		let successes = 6;
		let last: Response;
		do {
			clock.advance(12_000);
			last = await post({ cookie: sid });
			if (last.status === 201) {
				successes += 1;
			}
		} while (last.status === 201 && successes < 50);
		expect(last.status).toBe(429);
		expect(last.headers.get("ratelimit-limit")).toBe("30");
		// 31건이 아니라 32건이다 — 막힐 때까지 흐른 시간(336초)에 시간 창이 2건 넘게 보충된다.
		expect(successes).toBe(32);
	});

	test("사이트 전체는 31번째가 429 와 error 로그 한 줄이고 1분 뒤 다시 통과한다(G17)", async () => {
		const { post, cookie, clock, errors } = rig();
		const greedy = await cookie();
		await fill(post, greedy, 5);
		// 세션 제한에서 막힌 요청은 전체 몫을 쓰지 않는다.
		for (let i = 0; i < 10; i += 1) {
			expect((await post({ cookie: greedy })).status).toBe(429);
		}
		for (let i = 0; i < 5; i += 1) {
			await fill(post, await cookie(), 5);
		}
		expect(errors).toEqual([]);
		const last = await cookie();
		expect((await post({ cookie: last })).status).toBe(429);
		expect(errors).toEqual([
			{
				msg: "site rate limit reached",
				fields: { rule: "write.entry.site" },
			},
		]);
		clock.advance(60_000);
		expect((await post({ cookie: last })).status).toBe(201);
	});
});
