// identity 라우트·가드 시험(L2) — S2-2·S2-3 은 실제 시험이고 RequireAdmin(S2-4)의 변환·판정 시험(M1~M7)을 포함한다(S2-5 가드 시험은 guards.test.ts). apps/*/test 는 @pf/identity 를 임포트하지 않는다(B13).
// 가드는 실물 usecase 를 인메모리 가짜 저장소 위에 올려 만든다. 같은 시나리오를 실제 Postgres 에 거는 쪽은 integration/me.test.ts 다.
import { describe, expect, test } from "bun:test";
import { EXIT_CODES, exitCodeOf, MemoryRateLimiter } from "@pf/infra";
import {
	RequestInProgressError,
	Result,
	TransientError,
	ValidationError,
} from "@pf/kernel";
import { DISPLAY_NAME_RULES } from "@pf/protocol";
import { FakeClock, FakeIdGenerator } from "@pf/testkit";
import { Elysia } from "elysia";
import {
	GuardChain,
	type RequestContext,
	RequireAdmin,
	SessionGuard,
} from "../src/compose/guards.ts";
import { createWriteLockStatus } from "../src/compose/guestbook-routes.ts";
import {
	composeIdentity,
	createIdentityRoutes,
	handleBeginGithubLogin,
	handleGithubCallback,
	handleLogout,
	handleUpdateProfile,
	type IdentityRouteDeps,
	identitySettings,
	setCookieHeader,
} from "../src/compose/identity-routes.ts";
import { createApiApp } from "../src/compose/routes.ts";
import {
	fakeUser,
	InMemorySessions,
	InMemoryUow,
} from "./support/in-memory-sessions.ts";
import { oauthTestConfig } from "./support/oauth-config.ts";
import {
	checkOk,
	contextFor,
	type GuardScenarioEnv,
	guardRig,
	HOUR_MS,
	sessionGuardScenarios,
	T0,
} from "./support/session-guard-scenarios.ts";
import {
	unusedGuestbook,
	unusedIdentityPorts,
} from "./support/unused-ports.ts";

const RAW = "A".repeat(43);

function makeFakeEnv() {
	const store = new InMemorySessions();
	const uow = new InMemoryUow();
	const env: GuardScenarioEnv = {
		sessions: store,
		uow,
		clock: new FakeClock(T0),
		ids: new FakeIdGenerator(),
		// 갱신은 마이크로태스크만 쓴다 — 타이머 한 번이면 떠 있는 갱신이 끝난다.
		settleTouch: async () => {
			await Bun.sleep(0);
		},
	};
	return { env, store, uow };
}

const settle = () => Bun.sleep(0);

describe("Set-Cookie 직렬화", () => {
	test("A1 운영 값은 Secure 를 붙이고 Domain 이 없다", () => {
		expect(
			setCookieHeader(
				{ name: "__Host-sid", value: RAW, maxAgeSeconds: 604800 },
				{ secure: true, path: "/" },
			),
		).toBe(
			`__Host-sid=${RAW}; Path=/; Max-Age=604800; HttpOnly; SameSite=Lax; Secure`,
		);
	});

	test("A2 개발 값은 Secure 가 없다", () => {
		const header = setCookieHeader(
			{ name: "sid", value: RAW, maxAgeSeconds: 604800 },
			{ secure: false, path: "/" },
		);
		expect(header).toBe(
			`sid=${RAW}; Path=/; Max-Age=604800; HttpOnly; SameSite=Lax`,
		);
		expect(header).not.toContain("Domain");
	});
});

describe("identitySettings", () => {
	const base = {
		...oauthTestConfig,
		SESSION_COOKIE_NAME: "sid",
		COOKIE_SECURE: false,
	};

	test("A3 수명(일)이 1 이상의 정수가 아니면 종료 코드 78 이다", () => {
		for (const ttl of [0, -1, 1.5]) {
			let thrown: unknown;
			try {
				identitySettings({ ...base, SESSION_TTL_DAYS: ttl });
			} catch (error) {
				thrown = error;
			}
			expect(exitCodeOf(thrown)).toBe(EXIT_CODES.CONFIG);
		}
		expect(
			identitySettings({ ...base, SESSION_TTL_DAYS: 7 }).policy
				.cookieMaxAgeSeconds,
		).toBe(604800);
	});

	test("A4 __Host- 쿠키인데 Secure 가 꺼져 있으면 78 이고 sid 는 통과한다", () => {
		let thrown: unknown;
		try {
			identitySettings({
				...oauthTestConfig,
				SESSION_COOKIE_NAME: "__Host-sid",
				COOKIE_SECURE: false,
				SESSION_TTL_DAYS: 7,
			});
		} catch (error) {
			thrown = error;
		}
		expect(exitCodeOf(thrown)).toBe(EXIT_CODES.CONFIG);
		expect(() =>
			identitySettings({ ...base, SESSION_TTL_DAYS: 7 }),
		).not.toThrow();
	});

	test("A5 GITHUB_REDIRECT_URI 의 오리진이 PUBLIC_ORIGIN 과 다르면 78 이고 같은 오리진은 통과한다", () => {
		for (const overrides of [
			// AI 수정: 이번 수정이 지운 스킴 있는 오리진 불일치 두 사례를 되살렸다(PUBLIC_ORIGIN 은 base 의 http://localhost:8080). 사례 변수를 overrides 로 바꿔 사례마다 덮어쓸 키만 적게 했다.
			{
				GITHUB_REDIRECT_URI: "http://127.0.0.1:8080/api/auth/github/callback",
			},
			{
				GITHUB_REDIRECT_URI: "http://localhost:3001/api/auth/github/callback",
			},
			// 직접 작성(H): 스킴 없는 두 값의 오리진이 모두 "null" 이어도 불일치로 본다 (TD-15 15-1)
			{
				PUBLIC_ORIGIN: "localhost:8080",
				GITHUB_REDIRECT_URI: "localhost:3001/api/auth/github/callback",
			},
			// 직접 작성 끝
		]) {
			let thrown: unknown;
			try {
				identitySettings({
					...base,
					SESSION_TTL_DAYS: 7,
					// AI 수정: 사례의 덮어쓸 키를 그대로 펼친다(위 사례 구조 변경에 맞춤).
					...overrides,
				});
			} catch (error) {
				thrown = error;
			}
			expect(exitCodeOf(thrown)).toBe(EXIT_CODES.CONFIG);
			// AI 수정: 다른 설정 검사가 던진 78 로도 초록이 되지 않게 오리진 검사의 메시지를 단언한다(리뷰 제안).
			expect((thrown as Error).message).toContain(
				"GITHUB_REDIRECT_URI 의 오리진",
			);
		}
		expect(() =>
			identitySettings({ ...base, SESSION_TTL_DAYS: 7 }),
		).not.toThrow();
	});

	test("M1 ADMIN_GITHUB_IDS 에 0·음수·정수가 아닌 값이 있으면 종료 코드 78 이다", () => {
		for (const ids of [[0], [-5], [42, 0], [1.5]]) {
			let thrown: unknown;
			try {
				identitySettings({
					...base,
					SESSION_TTL_DAYS: 7,
					ADMIN_GITHUB_IDS: ids,
				});
			} catch (error) {
				thrown = error;
			}
			expect(exitCodeOf(thrown)).toBe(EXIT_CODES.CONFIG);
		}
		expect(() =>
			identitySettings({
				...base,
				SESSION_TTL_DAYS: 7,
				ADMIN_GITHUB_IDS: [42],
			}),
		).not.toThrow();
	});

	test("M2 ADMIN_GITHUB_IDS 가 비어 있으면 종료 코드 78 이다", () => {
		let thrown: unknown;
		try {
			identitySettings({ ...base, SESSION_TTL_DAYS: 7, ADMIN_GITHUB_IDS: [] });
		} catch (error) {
			thrown = error;
		}
		expect(exitCodeOf(thrown)).toBe(EXIT_CODES.CONFIG);
	});

	test("A6 프로필 멱등 장치는 조립에서 이름 identity.update_profile 을 실행기에 넘긴다", async () => {
		const { env, uow } = makeFakeEnv();
		const composed = composeIdentity({
			settings: identitySettings({
				...base,
				SESSION_TTL_DAYS: 7,
			}),
			uow,
			sessions: env.sessions,
			...unusedIdentityPorts(),
			// 선점 단계에서 거절해 본문 없이 실행기 호출만 일으킨다.
			idempotency: {
				claim: async () =>
					Result.err(new RequestInProgressError({ message: "x" })),
			} as unknown as Parameters<typeof composeIdentity>[0]["idempotency"],
			clock: env.clock,
			ids: env.ids,
			log: { info: () => {}, warn: () => {} },
		});
		type Handle = typeof composed.routes.profile.handle;
		await composed.routes.profile.handle(
			{ actorKey: { value: "user:1" } } as unknown as Parameters<Handle>[0],
			{ displayName: "새이름" },
			{} as unknown as Parameters<Handle>[2],
		);
		expect(uow.names).toContain("identity.update_profile");
	});
});

sessionGuardScenarios("인메모리", async () => makeFakeEnv().env);

describe("세션 가드 — 가짜 저장소 전용", () => {
	test("A8 쿠키가 없거나 형식이 틀리면 저장소를 조회하지 않는다", async () => {
		const { env, store } = makeFakeEnv();
		const { composed } = guardRig(env);
		const guard = composed.routes.sessionGuard;
		await checkOk(guard, contextFor());
		await checkOk(guard, contextFor("sid=x"));
		expect(store.lookupCalls).toBe(0);
	});

	test("A9 required 는 쿠키가 없으면 401 이고 optional 은 익명으로 통과시킨다", async () => {
		const { env, store } = makeFakeEnv();
		const { composed, info } = guardRig(env);
		const required = await new SessionGuard(composed.guard, "required").check(
			contextFor(),
		);
		expect(required.ok).toBe(false);
		if (!required.ok) {
			expect(required.error.code).toBe("unauthenticated");
			expect(required.error.httpStatus).toBe(401);
		}
		expect(store.size).toBe(0);
		expect(info).toEqual([]);

		const optional = await checkOk(
			new SessionGuard(composed.guard, "optional"),
			contextFor(),
		);
		expect(optional.actor).toBeUndefined();
		expect(optional.setCookie).toBeUndefined();
		expect(store.size).toBe(0);
	});

	test("A10 갱신은 간격이 지났을 때만 한 번 호출된다", async () => {
		const { env, store } = makeFakeEnv();
		const { composed } = guardRig(env);
		const guard = composed.routes.sessionGuard;
		const first = await checkOk(guard, contextFor());
		const cookie = `sid=${first.setCookie?.value.reveal()}`;
		env.clock.set(new Date(T0.getTime() + 59 * 60 * 1000));
		await checkOk(guard, contextFor(cookie));
		await settle();
		expect(store.touchCalls).toBe(0);
		env.clock.set(new Date(T0.getTime() + HOUR_MS));
		await checkOk(guard, contextFor(cookie));
		await settle();
		expect(store.touchCalls).toBe(1);
	});

	describe("A11 실패 경로", () => {
		test("조회가 일시 장애면 503 이다", async () => {
			const { env, store } = makeFakeEnv();
			const { composed } = guardRig(env);
			const guard = composed.routes.sessionGuard;
			const first = await checkOk(guard, contextFor());
			store.lookupError = new TransientError({ message: "x" });
			const result = await guard.check(
				contextFor(`sid=${first.setCookie?.value.reveal()}`),
			);
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error.httpStatus).toBe(503);
			}
		});

		test("갱신이 Err 로 끝나도 응답은 Ok 이고 쿠키가 실리며 경고 하나가 남는다", async () => {
			const { env, store } = makeFakeEnv();
			const { composed, warn } = guardRig(env);
			const guard = composed.routes.sessionGuard;
			const first = await checkOk(guard, contextFor());
			const raw = first.setCookie?.value.reveal() ?? "";
			store.touchError = new TransientError({ message: "SENTINEL-DETAIL" });
			env.clock.set(new Date(T0.getTime() + HOUR_MS));
			const ctx = await checkOk(guard, contextFor(`sid=${raw}`));
			expect(ctx.setCookie).toBeDefined();
			await settle();
			expect(warn).toEqual([
				{ msg: "session touch failed", fields: { "err.code": "unavailable" } },
			]);
			const logged = JSON.stringify(warn);
			expect(logged).not.toContain(raw);
			expect(logged).not.toContain(ctx.actor?.sessionId.value ?? "");
			expect(logged).not.toContain("SENTINEL-DETAIL");
		});

		test("갱신이 거절로 끝나도 처리되지 않은 거절 없이 경고 하나가 남는다", async () => {
			const { env, uow } = makeFakeEnv();
			const { composed, warn } = guardRig(env);
			const guard = composed.routes.sessionGuard;
			const first = await checkOk(guard, contextFor());
			uow.runError = new Error("연결 실패");
			env.clock.set(new Date(T0.getTime() + HOUR_MS));
			const ctx = await checkOk(
				guard,
				contextFor(`sid=${first.setCookie?.value.reveal()}`),
			);
			expect(ctx.setCookie).toBeDefined();
			await settle();
			expect(warn).toEqual([
				{ msg: "session touch failed", fields: { "err.code": "unknown" } },
			]);
		});

		test("발급이 일시 장애면 503 이고 발급 로그가 없다", async () => {
			const { env, store } = makeFakeEnv();
			const { composed, info } = guardRig(env);
			store.addError = new TransientError({ message: "x" });
			const result = await composed.routes.sessionGuard.check(contextFor());
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error.httpStatus).toBe(503);
			}
			expect(info).toEqual([]);
		});
	});

	test("A15 사용자 행이 없는 로그인 세션(orphan)은 경고 뒤 새 익명 세션을 받는다", async () => {
		const { env, store } = makeFakeEnv();
		const { composed, info, warn } = guardRig(env);
		const guard = composed.routes.sessionGuard;
		const first = await checkOk(guard, contextFor());
		const raw = first.setCookie?.value.reveal() ?? "";
		info.length = 0;
		store.markOrphans();
		const ctx = await checkOk(guard, contextFor(`sid=${raw}`));
		expect(warn).toEqual([
			{ msg: "session orphan", fields: { outcome: "orphan" } },
		]);
		expect(ctx.setCookie?.value.reveal()).not.toBe(raw);
		expect(info.map((entry) => entry.fields?.outcome)).toEqual(["orphan"]);
	});

	test("A16 갱신을 기다리지 않는다 — 갱신이 붙잡혀 있어도 요청이 끝난다", async () => {
		const { env, store } = makeFakeEnv();
		const { composed } = guardRig(env);
		const guard = composed.routes.sessionGuard;
		const first = await checkOk(guard, contextFor());
		const cookie = `sid=${first.setCookie?.value.reveal()}`;
		const release = store.holdTouch();
		env.clock.set(new Date(T0.getTime() + HOUR_MS));
		// 500ms 는 실패 판정용 상한이다 — 정상이면 마이크로초 안에 끝난다.
		const timedOut = Symbol("timedOut");
		const winner = await Promise.race([
			guard.check(contextFor(cookie)),
			Bun.sleep(500).then(() => timedOut),
		]);
		expect(winner).not.toBe(timedOut);
		expect(store.touchCompleted).toBe(0);
		release();
		await settle();
		expect(store.touchCompleted).toBe(1);
	});
});

describe("GET /api/me 라우트", () => {
	function makeRoutes() {
		const { env, store } = makeFakeEnv();
		const { composed } = guardRig(env);
		const app = createIdentityRoutes(
			() => composed.routes,
			() => "trace",
		);
		const get = (cookie?: string) =>
			app.handle(
				new Request(
					"http://localhost/api/me",
					cookie === undefined ? undefined : { headers: { cookie } },
				),
			);
		return { env, store, get };
	}

	test("A12 첫 요청은 쿠키를 내리고 같은 쿠키의 다음 요청은 내리지 않는다", async () => {
		const { get } = makeRoutes();
		const first = await get();
		expect(first.status).toBe(200);
		const setCookie = first.headers.get("set-cookie") ?? "";
		expect(setCookie).toMatch(
			/^sid=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=604800; HttpOnly; SameSite=Lax$/u,
		);
		expect(first.headers.get("cache-control")).toBe("no-store");
		const body = (await first.json()) as Record<string, unknown>;
		expect(Object.keys(body).sort()).toEqual([
			"displayName",
			"isAdmin",
			"kind",
			"writeLocked",
		]);
		expect(body.writeLocked).toBe(false);
		expect(body.kind).toBe("anonymous");

		const second = await get(setCookie.split(";")[0]);
		expect(second.status).toBe(200);
		expect(second.headers.get("set-cookie")).toBeNull();
		expect(((await second.json()) as { displayName: string }).displayName).toBe(
			(body as { displayName: string }).displayName,
		);
	});

	test("A13 갱신 간격이 지나면 같은 쿠키를 다시 내리고 반영된 뒤에는 내리지 않는다", async () => {
		const { env, get } = makeRoutes();
		const first = await get();
		const setCookie = first.headers.get("set-cookie") ?? "";
		const cookie = setCookie.split(";")[0] ?? "";
		const firstName = ((await first.json()) as { displayName: string })
			.displayName;
		env.clock.set(new Date(T0.getTime() + HOUR_MS));
		const renewed = await get(cookie);
		expect(renewed.status).toBe(200);
		expect(renewed.headers.get("set-cookie")).toBe(setCookie);
		expect(
			((await renewed.json()) as { displayName: string }).displayName,
		).toBe(firstName);
		await settle();
		const after = await get(cookie);
		expect(after.headers.get("set-cookie")).toBeNull();
	});
});

describe("RequireAdmin — 허용목록 판정(S2-4)", () => {
	/** 허용목록 [42] 로 조립한 체인과, 익명 쿠키를 발급해 그 세션을 지정한 사용자로 로그인시키는 도우미. */
	function adminRig() {
		const { env, store } = makeFakeEnv();
		env.clock.set(T0);
		const composed = composeIdentity({
			settings: identitySettings({
				...oauthTestConfig,
				SESSION_COOKIE_NAME: "sid",
				COOKIE_SECURE: false,
				SESSION_TTL_DAYS: 7,
				ADMIN_GITHUB_IDS: [42],
			}),
			uow: env.uow,
			sessions: env.sessions,
			...unusedIdentityPorts(),
			clock: env.clock,
			ids: env.ids,
			log: { info: () => {}, warn: () => {} },
		});
		const chain = new GuardChain([
			new SessionGuard(composed.guard, "optional"),
			new RequireAdmin(),
		]);
		/** 새 익명 세션을 발급하고 `user`(없으면 익명 그대로)로 로그인시킨 쿠키를 돌려준다. */
		const cookieFor = async (user?: ReturnType<typeof fakeUser>) => {
			const issued = await checkOk(composed.routes.sessionGuard, contextFor());
			const cookie = `sid=${issued.setCookie?.value.reveal()}`;
			if (user !== undefined) {
				store.loginAll(user);
			}
			return cookie;
		};
		return { composed, chain, cookieFor };
	}
	const admin = fakeUser({
		id: "u-42",
		githubId: 42n,
		login: "octo",
		displayName: "관리자",
	});
	const other = fakeUser({
		id: "u-43",
		githubId: 43n,
		login: "octo",
		displayName: "일반",
	});

	test("M3 허용목록의 숫자 ID 로 로그인한 사용자는 RequireAdmin 을 통과하고 행위자가 관리자다", async () => {
		const { chain, cookieFor } = adminRig();
		const result = await chain.run(contextFor(await cookieFor(admin)));
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.value.actor?.isAdmin).toBe(true);
			expect(result.value.actor?.kind).toBe("user");
		}
	});

	test("S2-4 RequireAdmin 은 관리자가 아니면 403 이다", async () => {
		const { chain, cookieFor } = adminRig();
		const result = await chain.run(contextFor(await cookieFor(other)));
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error.code).toBe("forbidden");
			expect(result.error.httpStatus).toBe(403);
		}
	});

	test("M5 로그인 이름이 같아도 숫자 ID 가 다르면 RequireAdmin 이 403 이다", async () => {
		const first = adminRig();
		expect(
			(await first.chain.run(contextFor(await first.cookieFor(admin)))).ok,
		).toBe(true);
		const second = adminRig();
		const denied = await second.chain.run(
			contextFor(await second.cookieFor(other)),
		);
		expect(denied.ok).toBe(false);
		if (!denied.ok) {
			expect(denied.error.code).toBe("forbidden");
		}
	});

	test("M6 익명은 RequireAdmin 에서 401 login_required 다", async () => {
		const { chain, cookieFor } = adminRig();
		const result = await chain.run(contextFor(await cookieFor()));
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error.code).toBe("login_required");
			expect(result.error.httpStatus).toBe(401);
		}
	});

	test("M7 GET /api/me 는 허용목록 사용자에게 isAdmin true, 아닌 사용자에게 false 를 돌려준다", async () => {
		const results: boolean[] = [];
		for (const user of [admin, other]) {
			const { composed, cookieFor } = adminRig();
			const app = createIdentityRoutes(
				() => composed.routes,
				() => "trace",
			);
			const cookie = await cookieFor(user);
			const response = await app.handle(
				new Request("http://localhost/api/me", { headers: { cookie } }),
			);
			expect(response.status).toBe(200);
			results.push(((await response.json()) as { isAdmin: boolean }).isAdmin);
		}
		expect(results).toEqual([true, false]);
	});
});

// ---- S2-3 — 로그인·콜백·로그아웃·프로필 처리기와 라우트 ----
// usecase 는 이 영역의 시험 대상이 아니다(identity 모듈이 시험한다) — 여기서는 대역으로 바꾸고 HTTP 모양(상태·헤더·쿠키 줄 수)과 체인 연결만 본다.

const ORIGIN = "http://localhost:8080";
const KEY = "0192f3a4-7b1c-7def-8123-456789abcdef";
const OAUTH_CLEAR = { name: "oauth", value: "", maxAgeSeconds: 0 };

function authDeps(overrides: Record<string, unknown> = {}) {
	const { env } = makeFakeEnv();
	const { composed } = guardRig(env);
	const deps = {
		...composed.routes,
		...overrides,
	} as unknown as IdentityRouteDeps;
	/** 같은 저장소에 익명 세션을 하나 발급하고 그 쿠키 헤더를 돌려준다. */
	const issueCookie = async () => {
		const first = await checkOk(composed.routes.sessionGuard, contextFor());
		return `sid=${first.setCookie?.value.reveal()}`;
	};
	return { deps, issueCookie };
}

function handlerCtx(url: string, over: Partial<RequestContext> = {}) {
	return {
		request: new Request(url),
		route: "r",
		traceId: "trace",
		actor: undefined,
		idempotencyKey: undefined,
		setCookie: undefined,
		...over,
	} as RequestContext;
}

// 가드가 갱신 대상 세션에 채우는 쿠키 — 응답이 이것을 싣지 않아야 하는 경로에서 쓴다.
const RENEWED = {
	name: "sid",
	value: { reveal: () => RAW },
	maxAgeSeconds: 604800,
} as unknown as RequestContext["setCookie"];

// 값을 돌려주는 처리기를 라우트에 태워 바깥에서 보이는 `Response` 로 받는다.
const respond = (
	handler: (set: Parameters<typeof handleLogout>[2]) => Promise<unknown>,
) =>
	new Elysia()
		.get("/", ({ set }) => handler(set))
		.handle(new Request("http://localhost/"));

const linesNamed = (response: Response, name: string) =>
	response.headers.getSetCookie().filter((line) => line.startsWith(`${name}=`));

describe("identitySettings — OAuth 쿠키", () => {
	const base = { ...oauthTestConfig, SESSION_TTL_DAYS: 7 };

	test("S1 COOKIE_SECURE 거짓이면 oauth, 참이면 __Secure-oauth 이고 Path 는 /api/auth 다", () => {
		const dev = identitySettings({
			...base,
			SESSION_COOKIE_NAME: "sid",
			COOKIE_SECURE: false,
		});
		expect(dev.oauthCookieName).toBe("oauth");
		expect(dev.oauthCookie).toEqual({ secure: false, path: "/api/auth" });
		const prod = identitySettings({
			...base,
			SESSION_COOKIE_NAME: "__Host-sid",
			COOKIE_SECURE: true,
		});
		expect(prod.oauthCookieName).toBe("__Secure-oauth");
		expect(prod.oauthCookie).toEqual({ secure: true, path: "/api/auth" });
		expect(prod.oauthStateSecret.byteLength).toBe(32);
	});
});

describe("GET /api/auth/github 처리기", () => {
	test("S2 302 와 Location 과 상태 쿠키 한 줄(Path=/api/auth·Max-Age=600), no-store 다", async () => {
		const seen: unknown[] = [];
		const { deps } = authDeps({
			beginLogin: {
				execute: async (_ctx: unknown, input: unknown) => {
					seen.push(input);
					return Result.ok({
						location: "https://github.com/login/oauth/authorize?x=1",
						cookie: { name: "oauth", value: "SEALED", maxAgeSeconds: 600 },
					});
				},
			},
		});
		const response = await handleBeginGithubLogin(
			handlerCtx("http://localhost/api/auth/github?returnTo=%2Fblog"),
			deps,
		);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(
			"https://github.com/login/oauth/authorize?x=1",
		);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(response.headers.getSetCookie()).toEqual([
			"oauth=SEALED; Path=/api/auth; Max-Age=600; HttpOnly; SameSite=Lax",
		]);
		expect(seen).toEqual([{ returnTo: "/blog" }]);
	});

	test("S3 returnTo 가 없으면 undefined 를 넘긴다", async () => {
		const seen: unknown[] = [];
		const { deps } = authDeps({
			beginLogin: {
				execute: async (_ctx: unknown, input: unknown) => {
					seen.push(input);
					return Result.ok({
						location: "https://github.com/x",
						cookie: OAUTH_CLEAR,
					});
				},
			},
		});
		await handleBeginGithubLogin(
			handlerCtx("http://localhost/api/auth/github"),
			deps,
		);
		expect(seen).toEqual([{ returnTo: undefined }]);
	});
});

describe("GET /api/auth/github/callback 처리기", () => {
	const signedIn = {
		kind: "signed_in",
		redirectTo: "/blog",
		sessionCookie: { name: "sid", value: "NEWTOKEN", maxAgeSeconds: 604800 },
		clearOauthCookie: OAUTH_CLEAR,
	};

	test("S4 성공은 302 와 쿠키 두 줄이고 가드의 갱신 쿠키는 싣지 않는다", async () => {
		const seen: unknown[] = [];
		const { deps } = authDeps({
			completeLogin: {
				execute: async (_ctx: unknown, input: unknown) => {
					seen.push(input);
					return Result.ok(signedIn);
				},
			},
		});
		const response = await handleGithubCallback(
			handlerCtx("http://localhost/api/auth/github/callback?code=C&state=S", {
				setCookie: RENEWED,
				request: new Request(
					"http://localhost/api/auth/github/callback?code=C&state=S",
					{ headers: { cookie: "oauth=SEALED" } },
				),
			}),
			deps,
		);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe("/blog");
		expect(response.headers.getSetCookie()).toHaveLength(2);
		const session = linesNamed(response, "sid");
		expect(session).toHaveLength(1);
		expect(session[0]).toContain("sid=NEWTOKEN;");
		expect(session[0]).not.toContain(RAW);
		expect(linesNamed(response, "oauth")[0]).toContain("Max-Age=0");
		expect(seen).toEqual([
			{
				code: "C",
				state: "S",
				error: undefined,
				stateCookie: "SEALED",
				traceId: "trace",
			},
		]);
	});

	test("S5 사용자 거부는 302 이고 상태 쿠키만 지운다", async () => {
		const { deps } = authDeps({
			completeLogin: {
				execute: async () =>
					Result.ok({
						kind: "denied",
						redirectTo: "/?loginError=user_denied",
						clearOauthCookie: OAUTH_CLEAR,
					}),
			},
		});
		const response = await handleGithubCallback(
			handlerCtx(
				"http://localhost/api/auth/github/callback?error=access_denied",
				{
					setCookie: RENEWED,
				},
			),
			deps,
		);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe("/?loginError=user_denied");
		expect(response.headers.getSetCookie()).toHaveLength(1);
		expect(linesNamed(response, "sid")).toHaveLength(0);
	});

	test("S6 usecase 오류는 던진다", async () => {
		const failure = new TransientError({ message: "x" });
		const { deps } = authDeps({
			completeLogin: { execute: async () => Result.err(failure) },
		});
		await expect(
			handleGithubCallback(handlerCtx("http://localhost/cb"), deps),
		).rejects.toBe(failure);
	});
});

describe("POST /api/auth/logout 처리기", () => {
	test("S7 200 {} 와 세션 쿠키 한 줄(Max-Age=0)이고 갱신 쿠키는 싣지 않는다", async () => {
		const { deps } = authDeps({
			logout: {
				execute: async () =>
					Result.ok({
						clearCookie: { name: "sid", value: "", maxAgeSeconds: 0 },
					}),
			},
		});
		const response = await respond((set) =>
			handleLogout(
				handlerCtx("http://localhost/api/auth/logout", { setCookie: RENEWED }),
				deps,
				set,
			),
		);
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("{}");
		const lines = linesNamed(response, "sid");
		expect(response.headers.getSetCookie()).toHaveLength(1);
		expect(lines[0]).toBe("sid=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
	});
});

describe("PUT /api/me/profile 처리기", () => {
	const actor = { actorKey: { value: "user:1" } };
	const me = { kind: "user", displayName: "새이름", isAdmin: false };

	function profileStub(replayed: boolean, scopes: unknown[]) {
		return {
			handle: async (_actor: unknown, _body: unknown, scope: unknown) => {
				scopes.push(scope);
				return Result.ok({
					replayed,
					response: {
						status: 200,
						body: { me: { ...me, writeLocked: false } },
					},
				});
			},
		};
	}
	const ctxFor = () =>
		handlerCtx("http://localhost/api/me/profile", {
			actor: actor as unknown as RequestContext["actor"],
			idempotencyKey: KEY,
			setCookie: RENEWED,
		});

	test("S8 신선한 요청은 응답을 그대로 싣고 재생 헤더가 없다 — 범위는 행위자 키·키·요청 해시다", async () => {
		const scopes: Record<string, string>[] = [];
		const { deps } = authDeps({ profile: profileStub(false, scopes) });
		const response = await respond((set) =>
			handleUpdateProfile(ctxFor(), deps, set, { displayName: "새이름" }),
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			me: { ...me, writeLocked: false },
		});
		expect(response.headers.get("idempotency-replayed")).toBeNull();
		expect(response.headers.get("cache-control")).toBe("no-store");
		// 가드가 갱신 쿠키를 냈으면 이 경로는 그 한 줄을 싣는다.
		expect(linesNamed(response, "sid")).toHaveLength(1);
		expect(scopes[0]?.actorKey).toBe("user:1");
		expect(scopes[0]?.key).toBe(KEY);
		expect(scopes[0]?.requestHash).toMatch(/^[0-9a-f]{64}$/u);
	});

	test("S9 재생이면 Idempotency-Replayed 헤더가 붙고 같은 본문은 같은 해시, 다른 본문은 다른 해시다", async () => {
		const scopes: Record<string, string>[] = [];
		const { deps } = authDeps({ profile: profileStub(true, scopes) });
		const replay = await respond((set) =>
			handleUpdateProfile(ctxFor(), deps, set, { displayName: "새이름" }),
		);
		expect(replay.headers.get("idempotency-replayed")).toBe("true");
		await respond((set) =>
			handleUpdateProfile(ctxFor(), deps, set, { displayName: "새이름" }),
		);
		await respond((set) =>
			handleUpdateProfile(ctxFor(), deps, set, { displayName: "다른" }),
		);
		expect(scopes[0]?.requestHash).toBe(scopes[1]?.requestHash ?? "");
		expect(scopes[2]?.requestHash).not.toBe(scopes[0]?.requestHash ?? "");
	});
});

describe("인증 라우트 — 체인과 오류 응답", () => {
	function makeApp(overrides: Record<string, unknown> = {}) {
		const { deps, issueCookie } = authDeps(overrides);
		const app = createApiApp({
			health: {} as never,
			requests: {
				recordFailure: () => undefined,
				recordRoute: () => undefined,
			} as never,
			traceId: () => "trace",
			guestbook: unusedGuestbook,
			identity: () => deps,
		});
		const send = (
			path: string,
			init: { method: string; headers?: Record<string, string>; body?: string },
		) => app.handle(new Request(`http://localhost${path}`, init));
		return { send, issueCookie };
	}
	const logoutStub = {
		logout: {
			execute: async () =>
				Result.ok({
					clearCookie: { name: "sid", value: "", maxAgeSeconds: 0 },
				}),
		},
	};
	const codeOf = async (response: Response) =>
		((await response.json()) as { error: { code: string } }).error.code;

	test("S10 로그아웃은 빈 본문 JSON 요청도 받고 200 {} 를 낸다", async () => {
		const { send } = makeApp(logoutStub);
		const response = await send("/api/auth/logout", {
			method: "POST",
			headers: { origin: ORIGIN, "content-type": "application/json" },
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({});
		expect(response.headers.getSetCookie()).toHaveLength(1);
	});

	test("S11 로그아웃은 JSON 이 아닌 Content-Type 과 헤더 없음을 400 으로 거절하고 Origin 이 다르면 403 이다", async () => {
		const { send } = makeApp(logoutStub);
		for (const headers of [
			{ origin: ORIGIN, "content-type": "text/plain" },
			{ origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
			{ origin: ORIGIN },
		]) {
			const response = await send("/api/auth/logout", {
				method: "POST",
				headers,
			});
			expect(response.status).toBe(400);
		}
		const cross = await send("/api/auth/logout", {
			method: "POST",
			headers: {
				origin: "https://evil.example",
				"content-type": "application/json",
			},
		});
		expect(cross.status).toBe(403);
	});

	test("S12 익명 세션으로 프로필을 바꾸면 401 login_required 다", async () => {
		const { send, issueCookie } = makeApp();
		const response = await send("/api/me/profile", {
			method: "PUT",
			headers: {
				origin: ORIGIN,
				"content-type": "application/json",
				"idempotency-key": KEY,
				cookie: await issueCookie(),
			},
			body: JSON.stringify({ displayName: "새이름" }),
		});
		expect(response.status).toBe(401);
		expect(await codeOf(response)).toBe("login_required");
	});

	test("S13 프로필은 Idempotency-Key 가 없으면 400 이고 본문이 스키마에 안 맞아도 400 이다", async () => {
		const { send, issueCookie } = makeApp();
		const cookie = await issueCookie();
		const noKey = await send("/api/me/profile", {
			method: "PUT",
			headers: { origin: ORIGIN, "content-type": "application/json", cookie },
			body: JSON.stringify({ displayName: "새이름" }),
		});
		expect(noKey.status).toBe(400);
		const badBody = await send("/api/me/profile", {
			method: "PUT",
			headers: {
				origin: ORIGIN,
				"content-type": "application/json",
				"idempotency-key": KEY,
				cookie,
			},
			body: JSON.stringify({ displayName: 1 }),
		});
		expect(badBody.status).toBe(400);
		// 본문 모양이 틀린 400 은 details 를 싣지 않는다.
		expect(await badBody.json()).toEqual({
			error: {
				code: "validation_failed",
				message: "Bad Request",
				traceId: "trace",
			},
		});
	});

	test("S14 선점 중인 같은 키는 409 이고 Retry-After: 1 이 붙는다", async () => {
		const passChain = new GuardChain([
			{
				name: "pass",
				order: 1,
				check: async (ctx) =>
					Result.ok({
						...ctx,
						actor: { actorKey: { value: "user:1" } } as never,
						idempotencyKey: KEY,
					}),
			},
		]);
		const { deps } = authDeps({
			profile: {
				handle: async () =>
					Result.err(new RequestInProgressError({ message: "x" })),
			},
		});
		const app = createApiApp({
			health: {} as never,
			requests: {
				recordFailure: () => undefined,
				recordRoute: () => undefined,
			} as never,
			traceId: () => "trace",
			guestbook: unusedGuestbook,
			identity: () => ({
				...deps,
				chains: { ...deps.chains, profile: passChain },
			}),
		});
		const response = await app.handle(
			new Request("http://localhost/api/me/profile", {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ displayName: "새이름" }),
			}),
		);
		expect(response.status).toBe(409);
		expect(response.headers.get("retry-after")).toBe("1");
	});
});

// ---- 프로필의 속도 제한과 이름 규칙 — 실제 composeIdentity 체인·처리기에 MemoryRateLimiter 와 고정 시계를 건다. 저장소만 대역이다.

function profileRig() {
	const { env, store } = makeFakeEnv();
	const composed = composeIdentity({
		settings: identitySettings({
			...oauthTestConfig,
			SESSION_COOKIE_NAME: "sid",
			COOKIE_SECURE: false,
			SESSION_TTL_DAYS: 7,
		}),
		uow: env.uow,
		sessions: env.sessions,
		...unusedIdentityPorts(),
		users: {
			updateDisplayName: async (
				_tx: unknown,
				_id: unknown,
				displayName: unknown,
			) => ({ displayName }),
		} as unknown as Parameters<typeof composeIdentity>[0]["users"],
		// 키를 언제나 새로 선점한다 — 재생 없이 본문이 매번 돈다.
		idempotency: {
			claim: async () => Result.ok({ kind: "claimed" }),
			complete: async () => undefined,
		} as unknown as Parameters<typeof composeIdentity>[0]["idempotency"],
		limiter: new MemoryRateLimiter(env.clock),
		clock: env.clock,
		ids: env.ids,
		log: { info: () => {}, warn: () => {} },
	});
	const app = createApiApp({
		health: {} as never,
		requests: {
			recordFailure: () => undefined,
			recordRoute: () => undefined,
		} as never,
		traceId: () => "trace",
		guestbook: unusedGuestbook,
		identity: () => composed.routes,
	});
	const anonymousCookie = async () => {
		const first = await checkOk(composed.routes.sessionGuard, contextFor());
		return `sid=${first.setCookie?.value.reveal()}`;
	};
	const userCookie = async () => {
		const cookie = await anonymousCookie();
		store.loginAll(
			fakeUser({
				id: "01900000-0000-7000-8000-0000000000aa",
				githubId: 42n,
				login: "octo",
				displayName: "옥토캣",
			}),
		);
		return cookie;
	};
	const put = (
		cookie: string | undefined,
		options: {
			displayName?: string;
			origin?: string;
			key?: string | null;
		} = {},
	) => {
		const { displayName = "새이름", origin = ORIGIN, key = KEY } = options;
		return app.handle(
			new Request("http://localhost/api/me/profile", {
				method: "PUT",
				headers: {
					origin,
					"content-type": "application/json",
					...(key === null ? {} : { "idempotency-key": key }),
					...(cookie === undefined ? {} : { cookie }),
				},
				body: JSON.stringify({ displayName }),
			}),
		);
	};
	const statuses = async (times: number, send: () => Promise<Response>) => {
		const collected: number[] = [];
		for (let attempt = 0; attempt < times; attempt += 1) {
			collected.push((await send()).status);
		}
		return collected;
	};
	return { env, app, anonymousCookie, userCookie, put, statuses };
}

describe("PUT /api/me/profile 속도 제한(write.profile)", () => {
	test("같은 사용자의 4번째 요청은 429 이고 대기 시간과 한도를 헤더로 알린다", async () => {
		const { userCookie, put, statuses } = profileRig();
		const cookie = await userCookie();
		expect(await statuses(3, () => put(cookie))).toEqual([200, 200, 200]);
		const rejected = await put(cookie);
		expect(rejected.status).toBe(429);
		expect(rejected.headers.get("Retry-After")).toBe("10");
		expect(rejected.headers.get("RateLimit-Limit")).toBe("3");
		expect(rejected.headers.get("RateLimit-Remaining")).toBe("0");
		expect(rejected.headers.get("RateLimit-Reset")).toBe("30");
		expect(await rejected.json()).toEqual({
			error: {
				code: "rate_limited",
				message: "Too Many Requests",
				traceId: "trace",
				details: { retryAfterSeconds: 10 },
			},
		});
	});

	test("Retry-After 만큼 시계가 지나면 다시 통과한다", async () => {
		const { env, userCookie, put, statuses } = profileRig();
		const cookie = await userCookie();
		await statuses(3, () => put(cookie));
		const rejected = await put(cookie);
		env.clock.advance(Number(rejected.headers.get("Retry-After")) * 1000);
		expect((await put(cookie)).status).toBe(200);
	});

	test("Origin 거절은 토큰을 쓰지 않는다", async () => {
		const { userCookie, put, statuses } = profileRig();
		const cookie = await userCookie();
		expect(
			await statuses(4, () => put(cookie, { origin: "https://evil.example" })),
		).toEqual([403, 403, 403, 403]);
		expect(await statuses(3, () => put(cookie))).toEqual([200, 200, 200]);
	});

	test("세션이 없는 요청은 한도에 걸리지 않고 매번 401 이다", async () => {
		const { put, statuses } = profileRig();
		expect(await statuses(4, () => put(undefined))).toEqual([
			401, 401, 401, 401,
		]);
	});

	test("한도를 다 쓰면 스키마 검사보다 먼저 429 다", async () => {
		const { userCookie, put, statuses } = profileRig();
		const cookie = await userCookie();
		await statuses(3, () => put(cookie));
		expect((await put(cookie, { key: null })).status).toBe(429);
	});

	test("익명 세션도 로그인 검사보다 먼저 한도를 센다", async () => {
		const { anonymousCookie, put, statuses } = profileRig();
		const cookie = await anonymousCookie();
		expect(await statuses(4, () => put(cookie))).toEqual([401, 401, 401, 429]);
	});

	test("한도는 행위자별이다", async () => {
		const { anonymousCookie, put, statuses } = profileRig();
		const first = await anonymousCookie();
		const second = await anonymousCookie();
		await statuses(3, () => put(first));
		expect((await put(first)).status).toBe(429);
		expect((await put(second)).status).toBe(401);
	});

	test("로그아웃에는 한도가 없다", async () => {
		const { app, statuses } = profileRig();
		const logout = () =>
			app.handle(
				new Request("http://localhost/api/auth/logout", {
					method: "POST",
					headers: { origin: ORIGIN, "content-type": "application/json" },
				}),
			);
		expect(await statuses(4, logout)).toEqual([200, 200, 200, 200]);
	});
});

describe("PUT /api/me/profile 이름 규칙 오류", () => {
	// 공개 목록에 규칙이 늘면 이 표가 컴파일되지 않는다.
	const invalidNames: Record<(typeof DISPLAY_NAME_RULES)[number], string> = {
		control: "a\u0001b",
		invisible: "ab\u202Ecd",
		edge_space: " 앞공백",
		repeated_space: "두  칸",
		length: "a",
	};

	test.each([...DISPLAY_NAME_RULES])(
		"%s 규칙을 어기면 400 에 그 규칙 이름만 싣는다",
		async (rule) => {
			const { userCookie, put } = profileRig();
			const response = await put(await userCookie(), {
				displayName: invalidNames[rule],
			});
			expect(response.status).toBe(400);
			// 전체 비교 — 입력 원문이나 다른 필드가 섞이면 실패한다.
			expect(await response.json()).toEqual({
				error: {
					code: "invalid_display_name",
					message: "Bad Request",
					traceId: "trace",
					details: { rule },
				},
			});
		},
	);
});

// ---- 응답 계약 고정 — 처리기가 Response 를 만들든 값을 돌려주든 바깥에서 보이는 것은 같아야 한다.

describe("JSON 라우트 셋의 응답 계약", () => {
	const appWith = (overrides: Record<string, unknown>) => {
		const { deps, issueCookie } = authDeps(overrides);
		const app = createApiApp({
			health: {} as never,
			requests: {
				recordFailure: () => undefined,
				recordRoute: () => undefined,
			} as never,
			traceId: () => "trace",
			guestbook: unusedGuestbook,
			identity: () => deps,
		});
		return { app, issueCookie };
	};

	const expectContract = async (
		response: Response,
		expected: { cookies: (string | RegExp)[]; replayed: string | null },
	) => {
		expect(response.status).toBe(200);
		// 매개변수(`;charset=utf-8`)가 붙으면 계약이 달라진 것이다.
		expect(response.headers.get("content-type")).toBe("application/json");
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(response.headers.get("idempotency-replayed")).toBe(
			expected.replayed,
		);
		const lines = response.headers.getSetCookie();
		expect(lines).toHaveLength(expected.cookies.length);
		for (const [index, line] of expected.cookies.entries()) {
			expect(lines[index]).toMatch(line);
		}
		return response.text();
	};

	test("GET /api/me", async () => {
		const { app } = appWith({});
		const response = await app.handle(new Request("http://localhost/api/me"));
		const body = await expectContract(response, {
			cookies: [
				/^sid=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=604800; HttpOnly; SameSite=Lax$/u,
			],
			replayed: null,
		});
		const me = JSON.parse(body) as { displayName: string };
		expect(body).toBe(
			JSON.stringify({
				kind: "anonymous",
				displayName: me.displayName,
				isAdmin: false,
				writeLocked: false,
			}),
		);
	});

	test("POST /api/auth/logout", async () => {
		const { app } = appWith({
			logout: {
				execute: async () =>
					Result.ok({
						clearCookie: { name: "sid", value: "", maxAgeSeconds: 0 },
					}),
			},
		});
		const response = await app.handle(
			new Request("http://localhost/api/auth/logout", {
				method: "POST",
				headers: { origin: ORIGIN, "content-type": "application/json" },
			}),
		);
		const body = await expectContract(response, {
			cookies: ["sid=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"],
			replayed: null,
		});
		expect(body).toBe("{}");
	});

	test.each([false, true])(
		"PUT /api/me/profile (재생 %p)",
		async (replayed) => {
			const me = { kind: "user", displayName: "새이름", isAdmin: false };
			const { deps } = authDeps();
			const passThrough = {
				run: async (ctx: RequestContext) =>
					Result.ok({
						...ctx,
						actor: { actorKey: { value: "user:1" } },
						idempotencyKey: KEY,
						setCookie: RENEWED,
					}),
			};
			const { app } = appWith({
				chains: { ...deps.chains, profile: passThrough },
				profile: {
					handle: async () =>
						Result.ok({
							replayed,
							response: {
								status: 200,
								body: { me: { ...me, writeLocked: false } },
							},
						}),
				},
			});
			const response = await app.handle(
				new Request("http://localhost/api/me/profile", {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ displayName: "새이름" }),
				}),
			);
			const body = await expectContract(response, {
				cookies: [`sid=${RAW}; Path=/; Max-Age=604800; HttpOnly; SameSite=Lax`],
				replayed: replayed ? "true" : null,
			});
			expect(body).toBe(JSON.stringify({ me: { ...me, writeLocked: false } }));
		},
	);
});

describe("값 반환 라우트의 Set-Cookie 두 줄", () => {
	test("set.headers 에 배열을 주면 쉼표로 합치지 않고 두 줄로 나간다", async () => {
		const app = new Elysia().get("/", ({ set }) => {
			set.headers["set-cookie"] = ["a=1; Path=/", "b=2; Path=/"];
			return { ok: true };
		});
		const response = await app.handle(new Request("http://localhost/"));
		expect(response.headers.getSetCookie()).toEqual([
			"a=1; Path=/",
			"b=2; Path=/",
		]);
	});
});

// ---- 쓰기 잠금 상태를 응답에 싣는 자리(D10·D16)

describe("writeLocked 응답", () => {
	const reading = (
		execute: Parameters<typeof createWriteLockStatus>[0]["execute"],
	) => {
		const errors: string[] = [];
		const status = createWriteLockStatus(
			{ execute },
			{ error: (msg) => void errors.push(msg) },
		);
		return { status, errors };
	};

	test("W1 잠겨 있으면 사유까지, 열려 있으면 거짓만 낸다", async () => {
		const locked = reading(async () =>
			Result.ok({ writeLocked: true, reason: "점검" }),
		);
		expect(await locked.status()).toEqual({
			writeLocked: true,
			writeLockReason: "점검",
		});
		const open = reading(async () => Result.ok({ writeLocked: false }));
		expect(await open.status()).toEqual({ writeLocked: false });
		expect([...locked.errors, ...open.errors]).toEqual([]);
	});

	test("W2 읽지 못하면 Err 든 예외든 /api/me 는 200 잠김이고 오류 로그가 한 줄이다", async () => {
		for (const execute of [
			async () => Result.err(new ValidationError({ message: "x" })),
			async () => {
				throw new Error("boom");
			},
		]) {
			const { status, errors } = reading(execute);
			const { env } = makeFakeEnv();
			const composed = composeIdentity({
				settings: identitySettings({
					...oauthTestConfig,
					SESSION_COOKIE_NAME: "sid",
					COOKIE_SECURE: false,
					SESSION_TTL_DAYS: 7,
				}),
				uow: env.uow,
				sessions: env.sessions,
				...unusedIdentityPorts(),
				writeLockStatus: status,
				clock: env.clock,
				ids: env.ids,
				log: { info: () => {}, warn: () => {} },
			});
			const app = createApiApp({
				health: {} as never,
				requests: {
					recordFailure: () => undefined,
					recordRoute: () => undefined,
				} as never,
				traceId: () => "trace",
				guestbook: unusedGuestbook,
				identity: () => composed.routes,
			});
			const response = await app.handle(new Request("http://localhost/api/me"));
			expect(response.status).toBe(200);
			const body = (await response.json()) as Record<string, unknown>;
			expect(body.writeLocked).toBe(true);
			expect("writeLockReason" in body).toBe(false);
			expect(errors).toEqual(["write lock state unavailable"]);
		}
	});

	test("W3 프로필 재생 응답의 writeLocked 는 저장본이 아니라 지금 값이다", async () => {
		const { deps } = authDeps({
			writeLockStatus: async () => ({ writeLocked: true }),
			profile: {
				handle: async () =>
					Result.ok({
						replayed: true,
						response: {
							status: 200,
							body: { me: { displayName: "a", writeLocked: false } },
						},
					}),
			},
		});
		const set = { headers: {} as Record<string, string> };
		const body = await handleUpdateProfile(
			{
				...contextFor(),
				actor: { actorKey: { value: "user:1" } } as never,
				idempotencyKey: KEY,
			},
			deps,
			set,
			{ displayName: "a" },
		);
		expect(body.me).toMatchObject({ displayName: "a", writeLocked: true });
	});
});
