// 세션 가드 시나리오 스위트(C1~C6) — 인메모리 가짜(L2)와 실제 Postgres(L3)에 같은 단언을 건다. 시험 지원이다(이름에 .test 없음).
// identity 의 계약 스위트를 쓸 수 없어(B13-impl-app) 같은 모양으로 api 쪽에 둔다 — 가짜가 실물과 어긋나면 같은 시나리오 이름이 한쪽만 빨개진다.
// 양쪽에서 관측할 수 있는 것(가드 결과·setCookie·행위자·시각 경계)만 단언한다. 호출 횟수·실패 주입은 가짜 전용 시험(identity-routes.test.ts)이다.
import { describe, expect, test } from "bun:test";
import type { UnitOfWork } from "@pf/db";
import { MemoryRateLimiter } from "@pf/infra";
import type { AppError, IdGenerator, Result } from "@pf/kernel";
import type { FakeClock } from "@pf/testkit";
import type { RequestContext } from "../../src/compose/guards.ts";
import {
	composeIdentity,
	identitySettings,
} from "../../src/compose/identity-routes.ts";
import { oauthTestConfig } from "./oauth-config.ts";
import { unusedIdentityPorts } from "./unused-ports.ts";

export const T0 = new Date("2026-01-01T00:00:00.000Z");
export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

export type GuardScenarioEnv = {
	readonly sessions: Parameters<typeof composeIdentity>[0]["sessions"];
	readonly uow: UnitOfWork;
	readonly clock: FakeClock;
	readonly ids: IdGenerator;
	/** 떠 있는 갱신이 저장소에 반영될 때까지 기다린다 — 갱신을 띄운 요청 뒤에 다음 단계로 가기 전에 부른다. */
	readonly settleTouch: (sessionId: string, touchedAt: Date) => Promise<void>;
};

export type LogEntry = {
	readonly msg: string;
	readonly fields: Readonly<Record<string, unknown>> | undefined;
};

/** 개발 값(sid·비Secure·7일)으로 가드를 짓고 로그를 기록한다. 시계는 T0 로 맞춘다. */
export function guardRig(env: GuardScenarioEnv) {
	env.clock.set(T0);
	const info: LogEntry[] = [];
	const warn: LogEntry[] = [];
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
		// 프로필 체인을 실제로 지나는 시험이 있어 위의 던지는 대역을 덮는다.
		limiter: new MemoryRateLimiter(env.clock),
		clock: env.clock,
		ids: env.ids,
		log: {
			info: (msg, fields) => void info.push({ msg, fields }),
			warn: (msg, fields) => void warn.push({ msg, fields }),
		},
	});
	return { composed, info, warn };
}

/** 쿠키 헤더(없으면 생략)를 실은 `/api/me` 요청의 가드 입력. */
export function contextFor(cookie?: string): RequestContext {
	return {
		request: new Request(
			"http://localhost/api/me",
			cookie === undefined ? undefined : { headers: { cookie } },
		),
		route: "/api/me",
		traceId: "trace",
		actor: undefined,
		idempotencyKey: undefined,
		setCookie: undefined,
	};
}

/** 가드를 부르고 `Ok` 의 컨텍스트를 돌려준다 — `Err` 면 던진다. */
export async function checkOk(
	guard: {
		check(ctx: RequestContext): Promise<Result<RequestContext, AppError>>;
	},
	ctx: RequestContext,
): Promise<RequestContext> {
	const result = await guard.check(ctx);
	if (!result.ok) {
		throw new Error("가드가 Err 를 돌려줬다", { cause: result.error });
	}
	return result.value;
}

function rawOf(ctx: RequestContext): string {
	if (ctx.setCookie === undefined) {
		throw new Error("setCookie 가 없다");
	}
	return ctx.setCookie.value.reveal();
}

function sessionIdOf(ctx: RequestContext): string {
	if (ctx.actor === undefined) {
		throw new Error("actor 가 없다");
	}
	return ctx.actor.sessionId.value;
}

export function sessionGuardScenarios(
	label: string,
	makeEnv: () => Promise<GuardScenarioEnv>,
): void {
	async function start() {
		const env = await makeEnv();
		const rig = guardRig(env);
		const guard = rig.composed.routes.sessionGuard;
		const first = await checkOk(guard, contextFor());
		return { env, rig, guard, first, cookie: `sid=${rawOf(first)}` };
	}

	describe(`세션 가드 시나리오 (${label})`, () => {
		test("C1 쿠키가 없으면 익명 세션을 발급하고 쿠키를 내린다", async () => {
			const env = await makeEnv();
			const rig = guardRig(env);
			const ctx = await checkOk(rig.composed.routes.sessionGuard, contextFor());
			expect(ctx.actor?.kind).toBe("anonymous");
			expect(ctx.setCookie?.name).toBe("sid");
			expect(ctx.setCookie?.maxAgeSeconds).toBe(604800);
			expect(rawOf(ctx)).toMatch(/^[A-Za-z0-9_-]{43}$/u);
			expect(rig.info).toEqual([
				{
					msg: "session issued",
					fields: { usecase: "IssueAnonymousSession", outcome: "absent" },
				},
			]);
		});

		test("C2 발급된 쿠키로 다시 오면 같은 세션이고 쿠키를 다시 내리지 않는다", async () => {
			const { rig, guard, first, cookie } = await start();
			rig.info.length = 0;
			const again = await checkOk(guard, contextFor(`a=1; ${cookie}; b=2`));
			expect(again.setCookie).toBeUndefined();
			expect(sessionIdOf(again)).toBe(sessionIdOf(first));
			expect(rig.info).toEqual([]);
		});

		test("C3 만료된 쿠키는 새 익명 세션을 받는다", async () => {
			const { env, rig, guard, first, cookie } = await start();
			rig.info.length = 0;
			env.clock.set(new Date(T0.getTime() + 7 * DAY_MS + 1));
			const ctx = await checkOk(guard, contextFor(cookie));
			expect(rawOf(ctx)).not.toBe(rawOf(first));
			expect(sessionIdOf(ctx)).not.toBe(sessionIdOf(first));
			expect(rig.info.map((entry) => entry.fields?.outcome)).toEqual([
				"expired",
			]);
		});

		test("C4 형식이 틀린 쿠키는 새 익명 세션을 받는다", async () => {
			const env = await makeEnv();
			const rig = guardRig(env);
			const ctx = await checkOk(
				rig.composed.routes.sessionGuard,
				contextFor("sid=x"),
			);
			expect(ctx.setCookie).toBeDefined();
			expect(rig.info.map((entry) => entry.fields?.outcome)).toEqual([
				"malformed",
			]);
		});

		test("C5 갱신 간격이 지나면 같은 토큰의 쿠키를 다시 내리고 서버 만료가 밀린다", async () => {
			const { env, rig, guard, first, cookie } = await start();
			rig.info.length = 0;
			const touchedAt = new Date(T0.getTime() + HOUR_MS);
			env.clock.set(touchedAt);
			const renewed = await checkOk(guard, contextFor(cookie));
			expect(sessionIdOf(renewed)).toBe(sessionIdOf(first));
			expect(rawOf(renewed)).toBe(rawOf(first));
			expect(renewed.setCookie?.maxAgeSeconds).toBe(604800);
			expect(rig.info).toEqual([]);
			await env.settleTouch(sessionIdOf(first), touchedAt);
			// 발급 만료(T0+7일)는 지났고 갱신 만료(T0+1시간+7일)는 아직이다.
			env.clock.set(new Date(T0.getTime() + 7 * DAY_MS + 30 * 60 * 1000));

			// 직접 작성(H): later 시각을 상수로 두고 시계를 맞춘다 (TD-14 14-1)
			// 발급 만료(T0+7일)는 지났고 갱신 만료(T0+1시간+7일)는 아직이다.
			const laterAt = new Date(T0.getTime() + 7 * DAY_MS + 30 * 60 * 1000);
			env.clock.set(laterAt);
			// 직접 작성 끝
			const later = await checkOk(guard, contextFor(cookie));
			expect(sessionIdOf(later)).toBe(sessionIdOf(first));
			// 직접 작성(H): later 요청이 띄운 갱신도 기다려 시험 끝에 갱신이 떠 있지 않게 한다 (TD-14 14-1)
			await env.settleTouch(sessionIdOf(first), laterAt);
			// 직접 작성 끝
		});

		test("C6 갱신 간격 전에는 쿠키를 내리지 않고 만료도 옮겨지지 않는다", async () => {
			const { env, rig, guard, first, cookie } = await start();
			rig.info.length = 0;
			env.clock.set(new Date(T0.getTime() + 59 * 60 * 1000));
			const early = await checkOk(guard, contextFor(cookie));
			expect(early.setCookie).toBeUndefined();
			expect(sessionIdOf(early)).toBe(sessionIdOf(first));
			env.clock.set(new Date(T0.getTime() + 7 * DAY_MS + 1));
			const expired = await checkOk(guard, contextFor(cookie));
			expect(rig.info.map((entry) => entry.fields?.outcome)).toEqual([
				"expired",
			]);
			expect(sessionIdOf(expired)).not.toBe(sessionIdOf(first));
		});
	});
}
