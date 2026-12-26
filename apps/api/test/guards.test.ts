// 요청 가드 체인 시험(L2) — Origin·RateLimit·Schema 가드와 GuardChain 을 단위로, 그리고 ApiRoot 를 통한 종단으로 본다.
// 시간은 FakeClock 으로만 옮기고 limiter 는 FakeRateLimiter 를 호출 수를 세는 래퍼로 감싼다. apps/*/test 는 @pf/identity 를 임포트하지 않는다(B13).
import { describe, expect, test } from "bun:test";
import { SecretString } from "@pf/config";
import {
	type AppError,
	type RateDecision,
	type RateLimiter,
	type RateRule,
	Result,
} from "@pf/kernel";
import { FakeClock, FakeIdGenerator, FakeRateLimiter } from "@pf/testkit";
import {
	AuthorizationGuard,
	GuardChain,
	OriginGuard,
	RateLimitGuard,
	type RateLimitReport,
	type RateLimitRule,
	type RequestContext,
	type RequestGuard,
	SchemaGuard,
	SessionGuard,
} from "../src/compose/guards.ts";
import { ApiRoot } from "../src/compose/root.ts";
import { InMemorySessions, InMemoryUow } from "./support/in-memory-sessions.ts";
import { oauthTestConfig } from "./support/oauth-config.ts";
import {
	checkOk,
	contextFor,
	type GuardScenarioEnv,
	guardRig,
	T0,
} from "./support/session-guard-scenarios.ts";

const PUBLIC_ORIGIN = "http://localhost:8080";
const UUID = "0192f3a4-7b1c-7def-8123-456789abcdef";

/** limiter 를 감싸 호출 수와 키를 기록한다. */
class CountingLimiter implements RateLimiter {
	calls = 0;
	readonly keys: string[] = [];
	readonly #inner: RateLimiter;

	constructor(inner: RateLimiter) {
		this.#inner = inner;
	}

	hit(
		key: string,
		first: RateRule,
		...more: RateRule[]
	): Promise<RateDecision> {
		this.calls += 1;
		this.keys.push(key);
		return this.#inner.hit(key, first, ...more);
	}
}

function makeEnv() {
	const sessions = new InMemorySessions();
	const clock = new FakeClock(T0);
	const env: GuardScenarioEnv = {
		sessions,
		uow: new InMemoryUow(),
		clock,
		ids: new FakeIdGenerator(),
		settleTouch: async () => {
			await Bun.sleep(0);
		},
	};
	const rig = guardRig(env);
	const limiter = new CountingLimiter(new FakeRateLimiter(clock));
	return { env, sessions, clock, rig, limiter };
}

function writeContext(
	method: string,
	headers: Record<string, string> = {},
): RequestContext {
	return {
		request: new Request("http://localhost/w", {
			method,
			headers,
			...(method === "GET" || method === "HEAD" ? {} : { body: "{}" }),
		}),
		route: "/w",
		traceId: "trace",
		actor: undefined,
		idempotencyKey: undefined,
		setCookie: undefined,
	};
}

async function errorOf(
	guard: Pick<RequestGuard, "check">,
	ctx: RequestContext,
): Promise<AppError> {
	const result = await guard.check(ctx);
	if (result.ok) {
		throw new Error("가드가 Ok 를 돌려줬다");
	}
	return result.error;
}

describe("OriginGuard", () => {
	const guard = new OriginGuard(PUBLIC_ORIGIN);

	test.each(["POST", "PUT", "PATCH", "DELETE"])(
		"O2 %s 도 출처를 검사한다",
		async (method) => {
			const bad = await errorOf(
				guard,
				writeContext(method, { origin: "http://evil.example" }),
			);
			expect(bad.code).toBe("origin_mismatch");
			expect(bad.httpStatus).toBe(403);
			const ok = await guard.check(
				writeContext(method, { origin: PUBLIC_ORIGIN }),
			);
			expect(ok.ok).toBe(true);
		},
	);

	test("O3 Origin 이 없으면 Referer 로 판정한다", async () => {
		const ok = await guard.check(
			writeContext("POST", { referer: `${PUBLIC_ORIGIN}/page?x=1` }),
		);
		expect(ok.ok).toBe(true);
		const bad = await errorOf(
			guard,
			writeContext("POST", { referer: "http://evil.example/page" }),
		);
		expect(bad.code).toBe("origin_mismatch");
	});

	test("O4 Origin·Referer 가 둘 다 없으면 거절한다", async () => {
		expect((await errorOf(guard, writeContext("POST"))).code).toBe(
			"origin_mismatch",
		);
	});

	test.each(["null", "not a url", ""])(
		"O5 해석할 수 없는 Origin(%p)은 거절한다",
		async (origin) => {
			expect(
				(await errorOf(guard, writeContext("POST", { origin }))).code,
			).toBe("origin_mismatch");
		},
	);

	test("O6 Origin 이 있으면 Referer 가 맞아도 Origin 으로 판정한다", async () => {
		const bad = await errorOf(
			guard,
			writeContext("POST", {
				origin: "http://evil.example",
				referer: `${PUBLIC_ORIGIN}/`,
			}),
		);
		expect(bad.code).toBe("origin_mismatch");
	});

	test("O7 읽기 메서드는 다른 출처여도 통과한다", async () => {
		for (const method of ["GET", "HEAD"]) {
			const result = await guard.check(
				writeContext(method, { origin: "http://evil.example" }),
			);
			expect(result.ok).toBe(true);
		}
	});

	test("O8 공개 출처의 끝 슬래시·경로 차이는 정규화한다", async () => {
		const slashed = new OriginGuard(`${PUBLIC_ORIGIN}/`);
		const result = await slashed.check(
			writeContext("POST", { origin: PUBLIC_ORIGIN }),
		);
		expect(result.ok).toBe(true);
	});

	test("거절 메시지에 헤더 값을 싣지 않는다", async () => {
		const bad = await errorOf(
			guard,
			writeContext("POST", { origin: "http://SENTINEL-ORIGIN.example" }),
		);
		expect(bad.message).not.toContain("SENTINEL-ORIGIN");
	});
});

describe("SchemaGuard", () => {
	const JSON_HEADERS = { "content-type": "application/json" };

	test.each([
		[{}],
		[{ "content-type": "text/plain" }],
		[{ "content-type": "text/json" }],
	])("C1 JSON 이 아닌 쓰기(%o)는 400 이다", async (headers) => {
		const error = await errorOf(
			new SchemaGuard(false),
			writeContext("POST", headers),
		);
		expect(error.httpStatus).toBe(400);
		expect(error.code).toBe("validation_failed");
	});

	test("C1 charset 이 붙은 JSON 은 통과한다", async () => {
		const result = await new SchemaGuard(false).check(
			writeContext("POST", {
				"content-type": "Application/JSON; charset=utf-8",
			}),
		);
		expect(result.ok).toBe(true);
	});

	test("C2 멱등 키가 필수면 누락·비UUID 는 400, 대문자 UUID 는 통과한다", async () => {
		const guard = new SchemaGuard(true);
		expect(
			(await errorOf(guard, writeContext("POST", JSON_HEADERS))).code,
		).toBe("validation_failed");
		expect(
			(
				await errorOf(
					guard,
					writeContext("POST", {
						...JSON_HEADERS,
						"idempotency-key": "not-a-uuid",
					}),
				)
			).code,
		).toBe("validation_failed");
		const upper = UUID.toUpperCase();
		const ok = await checkOk(
			guard,
			writeContext("POST", { ...JSON_HEADERS, "idempotency-key": upper }),
		);
		expect(ok.idempotencyKey).toBe(upper);
	});

	test("C3 멱등 키가 필수가 아니면 누락이어도 통과하지만 JSON 검사는 한다", async () => {
		const guard = new SchemaGuard(false);
		const ok = await checkOk(guard, writeContext("POST", JSON_HEADERS));
		expect(ok.idempotencyKey).toBeUndefined();
		expect((await errorOf(guard, writeContext("POST"))).httpStatus).toBe(400);
	});

	test("C4 읽기 메서드는 두 검사를 하지 않는다", async () => {
		const result = await new SchemaGuard(true).check(writeContext("GET"));
		expect(result.ok).toBe(true);
	});
});

describe("RateLimitGuard", () => {
	const rule: RateLimitRule = {
		name: "w",
		windows: [{ capacity: 2, refillPerSecond: 0.5 }],
	};

	async function withActor(rig: ReturnType<typeof makeEnv>["rig"]) {
		return checkOk(rig.composed.routes.sessionGuard, contextFor());
	}

	test("R1 규칙이 없으면 limiter 를 부르지 않고 통과한다", async () => {
		const { limiter, rig } = makeEnv();
		const ctx = await withActor(rig);
		const result = await new RateLimitGuard(limiter, undefined).check(ctx);
		expect(result.ok).toBe(true);
		expect(limiter.calls).toBe(0);
	});

	test("R2 규칙이 있는데 행위자가 없으면 던진다", async () => {
		const { limiter } = makeEnv();
		await expect(
			new RateLimitGuard(limiter, rule).check(writeContext("POST")),
		).rejects.toThrow();
		expect(limiter.calls).toBe(0);
	});

	test("R4 두 창이 모두 막히면 대기는 최댓값이고 보고서는 막힌 창 기준이다", async () => {
		const { limiter, rig } = makeEnv();
		const ctx = await withActor(rig);
		const both: RateLimitRule = {
			name: "w",
			windows: [
				{ capacity: 1, refillPerSecond: 1 },
				{ capacity: 1, refillPerSecond: 0.5 },
			],
		};
		const guard = new RateLimitGuard(limiter, both);
		await checkOk(guard, ctx);
		const error = await errorOf(guard, ctx);
		const report = error.details as RateLimitReport;
		expect(report).toEqual({
			retryAfterSeconds: 2,
			limit: 1,
			remaining: 0,
			resetSeconds: 2,
		});
	});

	test("R5 키는 규칙 이름과 행위자별로 갈린다", async () => {
		const { limiter, rig } = makeEnv();
		const one: RateLimitRule = {
			name: "a",
			windows: [{ capacity: 1, refillPerSecond: 0.001 }],
		};
		const other: RateLimitRule = { ...one, name: "b" };
		const first = await withActor(rig);
		const second = await withActor(rig);
		const guardA = new RateLimitGuard(limiter, one);
		const guardB = new RateLimitGuard(limiter, other);
		await checkOk(guardA, first);
		// 같은 행위자라도 규칙 이름이 다르면 다른 버킷, 같은 규칙이라도 행위자가 다르면 다른 버킷이다.
		await checkOk(guardB, first);
		await checkOk(guardA, second);
		expect((await guardA.check(first)).ok).toBe(false);
		expect(new Set(limiter.keys).size).toBe(3);
	});

	test("R6 site 규칙은 행위자가 달라도 한 버킷이고 거절할 때만 onBlocked 를 부른다", async () => {
		const { limiter, rig } = makeEnv();
		const site: RateLimitRule = {
			name: "s",
			scope: "site",
			windows: [{ capacity: 1, refillPerSecond: 0.001 }],
		};
		let blocked = 0;
		const guard = new RateLimitGuard(limiter, site, () => {
			blocked += 1;
		});
		await checkOk(guard, await withActor(rig));
		expect(blocked).toBe(0);
		expect((await guard.check(await withActor(rig))).ok).toBe(false);
		expect(blocked).toBe(1);
		expect(limiter.keys).toEqual(["s:site", "s:site"]);
	});
});

describe("GuardChain", () => {
	function recorder(
		name: string,
		order: number,
		log: string[],
		result?: AppError,
	): RequestGuard {
		return {
			name,
			order,
			async check(ctx) {
				log.push(name);
				return result === undefined ? Result.ok(ctx) : Result.err(result);
			},
		};
	}

	test("K1 order 오름차순으로 부르고 같은 order 는 받은 순서다", async () => {
		const log: string[] = [];
		const chain = new GuardChain([
			recorder("d", 40, log),
			recorder("c1", 30, log),
			recorder("e", 50, log),
			recorder("c2", 30, log),
			recorder("a", 10, log),
			recorder("b", 20, log),
		]);
		const result = await chain.run(writeContext("POST"));
		expect(result.ok).toBe(true);
		expect(log).toEqual(["a", "b", "c1", "c2", "d", "e"]);
	});

	test("K2 앞 가드가 Err 면 뒤 가드는 부르지 않는다", async () => {
		const log: string[] = [];
		const origin = new OriginGuard(PUBLIC_ORIGIN);
		const chain = new GuardChain([recorder("after", 20, log), origin]);
		const result = await chain.run(writeContext("POST"));
		expect(result.ok).toBe(false);
		expect(log).toEqual([]);
	});

	test("K3 동시에 실패하면 앞 순서의 오류가 나온다", async () => {
		const chain = new GuardChain([
			new SchemaGuard(true),
			new OriginGuard(PUBLIC_ORIGIN),
		]);
		const result = await chain.run(
			writeContext("POST", {
				origin: "http://evil.example",
				"content-type": "application/json",
			}),
		);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error.httpStatus).toBe(403);
		}
	});

	test("K4 order 50 자리의 가드는 Schema 뒤에 불리고 없어도 체인은 통과한다", async () => {
		const log: string[] = [];
		const headers = {
			origin: PUBLIC_ORIGIN,
			"content-type": "application/json",
		};
		const withAuth = new GuardChain([
			recorder("authorization", 50, log),
			new OriginGuard(PUBLIC_ORIGIN),
			new SchemaGuard(false),
		]);
		expect((await withAuth.run(writeContext("POST", headers))).ok).toBe(true);
		expect(log).toEqual(["authorization"]);
		const without = new GuardChain([
			new OriginGuard(PUBLIC_ORIGIN),
			new SchemaGuard(false),
		]);
		expect((await without.run(writeContext("POST", headers))).ok).toBe(true);
	});

	test("K5 앞 가드의 출력 컨텍스트가 뒤 가드의 입력이 된다", async () => {
		const { env, limiter } = makeEnv();
		const rig = guardRig(env);
		const session = await checkOk(
			rig.composed.routes.sessionGuard,
			contextFor(),
		);
		const cookie = `sid=${session.setCookie?.value.reveal()}`;
		const chain = new GuardChain([
			new RateLimitGuard(limiter, {
				name: "w",
				windows: [{ capacity: 5, refillPerSecond: 1 }],
			}),
			new SessionGuard(rig.composed.guard, "required"),
		]);
		const result = await chain.run(writeContext("POST", { cookie }));
		expect(result.ok).toBe(true);
		const actorKey = session.actor?.actorKey.value;
		expect(limiter.keys).toEqual([`w:${actorKey}`]);
	});

	test("K6 받은 배열을 바꾸지 않는다", () => {
		const log: string[] = [];
		const guards = [recorder("b", 20, log), recorder("a", 10, log)];
		new GuardChain(guards);
		expect(guards.map((guard) => guard.name)).toEqual(["b", "a"]);
	});
});

// 종단 — ApiRoot 에 시험용 쓰기 경로를 더하고 일부러 순서를 섞은 체인을 돌린다.
describe("가드 체인 종단", () => {
	const RULE: RateLimitRule = {
		name: "write.test",
		windows: [{ capacity: 2, refillPerSecond: 0.5 }],
	};

	function makeApp() {
		const ctx = makeEnv();
		const root = new ApiRoot({
			config: {
				APP_ENV: "test",
				LOG_LEVEL: "debug",
				DATABASE_URL: new SecretString("postgres://u:pw@127.0.0.1:1/none"),
				API_PORT: 0,
				DRAIN_DELAY_MS: 0,
				...oauthTestConfig,
				SESSION_COOKIE_NAME: "sid",
				COOKIE_SECURE: false,
				SESSION_TTL_DAYS: 7,
			},
			clock: ctx.clock,
			ids: new FakeIdGenerator(),
			faults: { hit: async () => undefined },
			sink: { write: () => undefined },
		});
		// 일부러 섞은 순서 — Schema·RateLimit·Session·Origin.
		const chain = new GuardChain([
			new SchemaGuard(true),
			new RateLimitGuard(ctx.limiter, RULE),
			new SessionGuard(ctx.rig.composed.guard, "required"),
			new OriginGuard(PUBLIC_ORIGIN),
		]);
		root.app.post("/w", async ({ request }) => {
			const result = await chain.run({
				request,
				route: "/w",
				traceId: "trace",
				actor: undefined,
				idempotencyKey: undefined,
				setCookie: undefined,
			});
			if (!result.ok) {
				throw result.error;
			}
			return new Response(null, { status: 204 });
		});
		const send = (headers: Record<string, string>) =>
			root.handle(
				new Request("http://localhost/w", {
					method: "POST",
					headers,
					body: "{}",
				}),
			);
		return { ...ctx, send };
	}

	async function validHeaders(rig: ReturnType<typeof makeEnv>["rig"]) {
		const session = await checkOk(
			rig.composed.routes.sessionGuard,
			contextFor(),
		);
		return {
			origin: PUBLIC_ORIGIN,
			"content-type": "application/json",
			"idempotency-key": UUID,
			cookie: `sid=${session.setCookie?.value.reveal()}`,
		};
	}

	test("O1 다른 출처는 403 이고 세션 저장소·limiter 에 닿지 않는다", async () => {
		const app = makeApp();
		const headers = await validHeaders(app.rig);
		const before = app.sessions.lookupCalls;
		const bad = await app.send({ ...headers, origin: "http://evil.example" });
		expect(bad.status).toBe(403);
		expect(((await bad.json()) as { error: { code: string } }).error.code).toBe(
			"origin_mismatch",
		);
		expect(app.sessions.lookupCalls).toBe(before);
		expect(app.limiter.calls).toBe(0);
		// 대조 — 출처만 맞으면 같은 요청이 세션 저장소를 부른다.
		const ok = await app.send(headers);
		expect(ok.status).toBe(204);
		expect(app.sessions.lookupCalls).toBeGreaterThan(before);
	});

	test("S1 쿠키가 없으면 401 이고 limiter 를 부르지 않는다", async () => {
		const app = makeApp();
		const headers = await validHeaders(app.rig);
		const { cookie: _cookie, ...withoutCookie } = headers;
		const response = await app.send(withoutCookie);
		expect(response.status).toBe(401);
		expect(app.limiter.calls).toBe(0);
	});

	test("R3 한도를 넘으면 429 와 손계산한 Retry-After·RateLimit-* 를 싣는다", async () => {
		const app = makeApp();
		const headers = await validHeaders(app.rig);
		expect((await app.send(headers)).status).toBe(204);
		expect((await app.send(headers)).status).toBe(204);
		const limited = await app.send(headers);
		expect(limited.status).toBe(429);
		// capacity 2·초당 0.5: 토큰 0 → 1개까지 2000ms, 가득 차기까지 4000ms.
		expect(limited.headers.get("Retry-After")).toBe("2");
		expect(limited.headers.get("RateLimit-Limit")).toBe("2");
		expect(limited.headers.get("RateLimit-Remaining")).toBe("0");
		expect(limited.headers.get("RateLimit-Reset")).toBe("4");
		const body = (await limited.json()) as {
			error: { code: string; details: unknown };
		};
		expect(body.error.code).toBe("rate_limited");
		expect(body.error.details).toEqual({ retryAfterSeconds: 2 });
		// 시계를 옮기면 다시 통과한다.
		app.clock.advance(2000);
		expect((await app.send(headers)).status).toBe(204);
	});

	test("C1 JSON 이 아니면 400 validation_failed 다", async () => {
		const app = makeApp();
		const headers = await validHeaders(app.rig);
		const response = await app.send({
			...headers,
			"content-type": "text/plain",
		});
		expect(response.status).toBe(400);
		expect(
			((await response.json()) as { error: { code: string } }).error.code,
		).toBe("validation_failed");
	});
});

describe("AuthorizationGuard", () => {
	// allows 가 항상 거짓인 하위 클래스 — 거절 분기 셋(익명·사용자·행위자 없음)을 한 곳에서 본다.
	class DenyAll extends AuthorizationGuard {
		protected override allows(): boolean {
			return false;
		}
	}
	type Actor = NonNullable<RequestContext["actor"]>;
	const withActor = (kind: "anonymous" | "user"): RequestContext => ({
		...contextFor(),
		actor: { kind } as unknown as Actor,
	});

	test("Z1 로그인한 사용자가 거절되면 403 forbidden 이다", async () => {
		const result = await new DenyAll().check(withActor("user"));
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error.httpStatus).toBe(403);
			expect(result.error.code).toBe("forbidden");
		}
	});

	test("Z2 익명이 거절되면 401 login_required 다", async () => {
		const result = await new DenyAll().check(withActor("anonymous"));
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error.httpStatus).toBe(401);
			expect(result.error.code).toBe("login_required");
		}
	});

	test("Z3 행위자가 없으면 체인 조립 오류라 던진다", async () => {
		await expect(new DenyAll().check(contextFor())).rejects.toThrow(
			"세션 가드 뒤에서만",
		);
	});
});
