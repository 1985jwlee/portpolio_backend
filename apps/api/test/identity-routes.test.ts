// identity 라우트·가드 시험(L2) — S2-2 는 실제 시험이고 S2-4·S2-5 는 이름만 표시한 todo 다. apps/*/test 는 @pf/identity 를 임포트하지 않는다(B13).
// 가드는 실물 usecase 를 인메모리 가짜 저장소 위에 올려 만든다. 같은 시나리오를 실제 Postgres 에 거는 쪽은 integration/me.test.ts 다.
import { describe, expect, test } from "bun:test";
import { EXIT_CODES, exitCodeOf } from "@pf/infra";
import { TransientError } from "@pf/kernel";
import { FakeClock, FakeIdGenerator } from "@pf/testkit";
import { SessionGuard } from "../src/compose/guards.ts";
import {
	createIdentityRoutes,
	identitySettings,
	setCookieHeader,
} from "../src/compose/identity-routes.ts";
import { InMemorySessions, InMemoryUow } from "./support/in-memory-sessions.ts";
import {
	checkOk,
	contextFor,
	type GuardScenarioEnv,
	guardRig,
	HOUR_MS,
	sessionGuardScenarios,
	T0,
} from "./support/session-guard-scenarios.ts";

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

describe("identity 라우트 — 후속 행", () => {
	test.todo("S2-5 출처가 다르면 403 origin_mismatch 다");
	test.todo("S2-4 로그인이 필요한 경로는 로그인 없이 401 이다");
	test.todo("S2-5 한도를 넘으면 429 다");
	test.todo("S2-5 스키마에 맞지 않는 입력은 400 이다");
	test.todo("S2-4 RequireAdmin 은 관리자가 아니면 403 이다");
});
