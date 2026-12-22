// api 라우트·설정·기동 실패(L2) — DB 없이 ApiRoot 의 요청 처리(handle)와 닿지 않는 주소의 기동 실패를 잰다.
// 앱의 비조립 코드(시험 포함)는 모듈 구현을 임포트할 수 없어(B13) 헬스·로거 단위 시험은 modules/observability/test 에 있고,
// 여기서는 조립이 그것들을 올바르게 꽂았는지만 본다. DB 가 살아 있을 때의 readyz 200 은 integration/api-harness.test.ts(L3)다.
import { describe, expect, test } from "bun:test";
import {
	exitCodeFor,
	loadConfig,
	MapEnvSource,
	SecretString,
} from "@pf/config";
import { EXIT_CODES, exitCodeOf } from "@pf/infra";
import { ConfigError, RateLimitedError, TransientError } from "@pf/kernel";
import { t } from "elysia";
import { ApiRoot } from "../src/compose/root.ts";
import { apiSchema } from "../src/config.ts";
import { oauthTestConfig } from "./support/oauth-config.ts";

const URL_WITH_SECRET = "postgres://u:SENTINEL-PW@127.0.0.1:1/none";

function makeRoot(sessionTtlDays = 7) {
	const lines: Record<string, unknown>[] = [];
	let counter = 0;
	const root = new ApiRoot({
		config: {
			APP_ENV: "test",
			LOG_LEVEL: "debug",
			DATABASE_URL: new SecretString(URL_WITH_SECRET),
			API_PORT: 0,
			DRAIN_DELAY_MS: 0,
			...oauthTestConfig,
			SESSION_COOKIE_NAME: "sid",
			COOKIE_SECURE: false,
			SESSION_TTL_DAYS: sessionTtlDays,
		},
		clock: { now: () => new Date("2026-11-26T00:00:00.000Z") },
		ids: {
			next: () =>
				`00000000-0000-7000-8000-${String(++counter).padStart(12, "0")}`,
		},
		faults: { hit: async () => undefined },
		sink: { write: (line) => lines.push(JSON.parse(line)) },
	});
	const handle = (path: string, init?: RequestInit) =>
		root.handle(new Request(`http://localhost${path}`, init));
	return { root, lines, handle };
}

describe("healthz · readyz", () => {
	test("healthz 는 DB 와 무관하게 200 이고 버전을 싣는다", async () => {
		const { handle } = makeRoot();
		const response = await handle("/healthz");
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			status: "ok",
			version: expect.stringMatching(/^\d+\.\d+\.\d+/),
		});
	});

	test("기동 전 readyz 는 503 이다 — draining 으로 시작하고 DB 검사도 실패한다", async () => {
		const { handle } = makeRoot();
		const response = await handle("/readyz");
		expect(response.status).toBe(503);
		const body = (await response.json()) as {
			status: string;
			checks: Record<string, { status: string }>;
		};
		expect(body.status).toBe("fail");
		expect(body.checks.draining?.status).toBe("fail");
		expect(body.checks.db?.status).toBe("fail");
		// 본문에 접속 주소·비밀이 실리지 않는다(F17 §5).
		const text = JSON.stringify(body);
		expect(text).not.toContain("SENTINEL-PW");
		expect(text).not.toContain("postgres://");
	});

	test("draining 을 풀어도 DB 가 닿지 않으면 readyz 는 503 이고 healthz 는 200 이다", async () => {
		const { root, handle } = makeRoot();
		root.health.setDraining(false);
		expect((await handle("/readyz")).status).toBe(503);
		expect((await handle("/healthz")).status).toBe(200);
	});

	test("healthz 의 200 은 로그를 남기지 않고 readyz 의 503 은 error 로 남긴다", async () => {
		const { handle, lines } = makeRoot();
		await handle("/healthz");
		expect(lines).toEqual([]);
		await handle("/readyz");
		expect(lines.map((line) => line.level)).toEqual(["error"]);
		expect(lines[0]).toMatchObject({ route: "/readyz", status: 503 });
		expect(JSON.stringify(lines)).not.toContain("SENTINEL-PW");
	});
});

describe("오류 응답", () => {
	test("없는 경로는 공용 봉투의 404 이고 X-Trace-Id 와 본문 traceId 가 같다", async () => {
		const { handle, lines } = makeRoot();
		const response = await handle("/nope");
		expect(response.status).toBe(404);
		const body = (await response.json()) as {
			error: { code: string; message: string; traceId: string };
		};
		expect(body.error).toMatchObject({
			code: "not_found",
			message: "Not Found",
		});
		expect(response.headers.get("X-Trace-Id")).toBe(body.error.traceId);
		expect(lines[0]).toMatchObject({
			level: "warn",
			status: 404,
			route: "unmatched",
		});
		expect(JSON.stringify(lines)).not.toContain("/nope");
	});

	test("들어온 X-Trace-Id 가 uuid 이면 응답·로그가 그 값을 쓴다", async () => {
		const { handle, lines } = makeRoot();
		const traceId = "0192f3a4-7b1c-7def-8123-456789abcdef";
		const response = await handle("/nope", {
			headers: { "X-Trace-Id": traceId },
		});
		expect(response.headers.get("X-Trace-Id")).toBe(traceId);
		expect(lines[0]?.trace_id).toBe(traceId);
	});

	test("라우트가 던지면 내용 없는 500 이고 로그에는 unexpected 스택이 실린다", async () => {
		const { root, handle, lines } = makeRoot();
		// Elysia 의 메서드는 같은 인스턴스에 라우트를 더한다 — root.handle 이 이 라우트를 본다.
		root.app.get("/boom", () => {
			throw new Error("SENTINEL-INTERNAL-DETAIL");
		});
		const response = await handle("/boom");
		expect(response.status).toBe(500);
		const text = JSON.stringify(await response.json());
		expect(text).not.toContain("SENTINEL-INTERNAL-DETAIL");
		expect(text).toContain("internal_error");
		expect(lines[0]).toMatchObject({
			level: "error",
			status: 500,
			"err.kind": "unexpected",
		});
		expect(lines[0]).toHaveProperty(["err.stack"]);
	});

	test("E1 스키마 검증 실패는 400 validation_failed 이고 입력 값을 싣지 않는다", async () => {
		const { root, handle } = makeRoot();
		root.app.post("/typed", () => "ok", { body: t.Object({ n: t.Number() }) });
		const response = await handle("/typed", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ n: "SENTINEL-INPUT" }),
		});
		expect(response.status).toBe(400);
		const text = JSON.stringify(await response.json());
		expect(text).toContain("validation_failed");
		expect(text).not.toContain("SENTINEL-INPUT");
	});

	test("E2 깨진 JSON 은 400 이다", async () => {
		const { root, handle } = makeRoot();
		root.app.post("/typed", () => "ok", { body: t.Object({ n: t.Number() }) });
		const response = await handle("/typed", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{SENTINEL-BROKEN",
		});
		expect(response.status).toBe(400);
		expect(JSON.stringify(await response.json())).not.toContain(
			"SENTINEL-BROKEN",
		);
	});

	test("E3 보고서가 없는 RateLimitedError 는 헤더·details 없는 429 다", async () => {
		const { root, handle } = makeRoot();
		root.app.get("/limited", () => {
			throw new RateLimitedError({ message: "SENTINEL-DETAIL" });
		});
		const response = await handle("/limited");
		expect(response.status).toBe(429);
		expect(response.headers.get("Retry-After")).toBeNull();
		const body = (await response.json()) as { error: Record<string, unknown> };
		expect(body.error).not.toHaveProperty("details");
	});

	test("R2 분류된 오류는 표의 상태·코드이고 본문에 오류 내용이 없다", async () => {
		const { root, handle, lines } = makeRoot();
		root.app.get("/transient", () => {
			throw new TransientError({ message: "SENTINEL-DETAIL" });
		});
		const response = await handle("/transient");
		expect(response.status).toBe(503);
		const body = (await response.json()) as {
			error: { code: string; message: string; traceId: string };
		};
		expect(body.error).toMatchObject({
			code: "unavailable",
			message: "Service Unavailable",
		});
		expect(response.headers.get("X-Trace-Id")).toBe(body.error.traceId);
		expect(JSON.stringify(body)).not.toContain("SENTINEL-DETAIL");
		// 종료 로그가 err.* 를 싣는다.
		expect(lines.some((line) => "err.kind" in line)).toBe(true);
	});
});

describe("요청 로그의 route·req_id", () => {
	// Elysia 가 매칭한 템플릿이 종료 로그까지 오는지 본다 — 값이 든 경로는 어디에도 남지 않아야 한다(ADR-027).
	test("L1 경로 변수가 있는 라우트는 템플릿만 남긴다", async () => {
		const { root, handle, lines } = makeRoot();
		root.app.get("/entries/:id", () => "ok");
		expect((await handle("/entries/SENTINEL-ID")).status).toBe(200);
		expect(lines[0]).toMatchObject({ route: "/entries/:id", status: 200 });
		expect(JSON.stringify(lines)).not.toContain("SENTINEL-ID");
	});

	test("L2 스키마 위반·깨진 JSON·처리기 예외도 매칭된 템플릿을 남긴다", async () => {
		const { root, handle, lines } = makeRoot();
		root.app.post("/typed/:id", () => "ok", {
			body: t.Object({ n: t.Number() }),
		});
		root.app.get("/boom/:id", () => {
			throw new Error("x");
		});
		const post = (body: string) =>
			handle("/typed/SENTINEL-ID", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body,
			});
		await post(JSON.stringify({ n: "문자열" }));
		await post("{broken");
		await handle("/boom/SENTINEL-ID");
		expect(lines.map((line) => [line.status, line.route])).toEqual([
			[400, "/typed/:id"],
			[400, "/typed/:id"],
			[500, "/boom/:id"],
		]);
	});

	test("L3 identity 모듈의 라우트도 템플릿을 남긴다", async () => {
		const { handle, lines } = makeRoot();
		// 기동 전이라 500 이지만 매칭은 된다.
		await handle("/api/me");
		expect(lines[0]).toMatchObject({ route: "/api/me", status: 500 });
	});

	test("L4 nginx 가 넘긴 X-Request-Id 가 로그의 req_id 가 된다", async () => {
		const { handle, lines } = makeRoot();
		const rid = "0123456789abcdef0123456789abcdef";
		await handle("/nope", { headers: { "X-Request-Id": rid } });
		expect(lines[0]?.req_id).toBe(rid);
	});
});

describe("설정", () => {
	const env = (values: Record<string, string>) => new MapEnvSource(values);
	// GitHub·OAuth 필수 키(S2-3) — 값은 자리표시자다.
	const OAUTH_ENV = {
		PUBLIC_ORIGIN: "http://localhost:8080",
		GITHUB_CLIENT_ID: "id",
		GITHUB_CLIENT_SECRET: "SENTINEL-GH-SECRET",
		GITHUB_REDIRECT_URI: "http://localhost:8080/api/auth/github/callback",
		OAUTH_STATE_SECRET: "0123456789abcdef0123456789abcdef",
		ADMIN_GITHUB_IDS: "90001",
	};

	test("API_PORT 기본값은 3001 이고 DATABASE_URL 은 비밀 문자열이다", () => {
		const loaded = loadConfig(
			apiSchema,
			env({ ...OAUTH_ENV, DATABASE_URL: "postgres://u:p@h:5432/db" }),
		);
		expect(loaded.ok).toBe(true);
		if (loaded.ok) {
			expect(loaded.value.config.API_PORT).toBe(3001);
			expect(loaded.value.config.DATABASE_URL).toBeInstanceOf(SecretString);
			expect(JSON.stringify(loaded.value.config)).not.toContain("u:p@h");
		}
	});

	test("GitHub·OAuth 키가 없으면 키 이름만 담은 ConfigError 이고 값은 새지 않는다", () => {
		const loaded = loadConfig(
			apiSchema,
			env({ DATABASE_URL: "postgres://u:p@h:5432/db" }),
		);
		expect(loaded.ok).toBe(false);
		if (!loaded.ok) {
			expect(loaded.error.details).toMatchObject({
				missing: [
					"PUBLIC_ORIGIN",
					"GITHUB_CLIENT_ID",
					"GITHUB_CLIENT_SECRET",
					"GITHUB_REDIRECT_URI",
					"OAUTH_STATE_SECRET",
					"ADMIN_GITHUB_IDS",
				],
			});
			expect(exitCodeFor(loaded.error)).toBe(EXIT_CODES.CONFIG);
		}
	});

	test("DATABASE_URL 이 없으면 이름만 담은 ConfigError 이고 종료 코드는 78 이다", () => {
		const loaded = loadConfig(apiSchema, env(OAUTH_ENV));
		expect(loaded.ok).toBe(false);
		if (!loaded.ok) {
			expect(loaded.error).toBeInstanceOf(ConfigError);
			expect(loaded.error.details).toMatchObject({ missing: ["DATABASE_URL"] });
			expect(exitCodeFor(loaded.error)).toBe(EXIT_CODES.CONFIG);
		}
	});

	test("운영에서 개발 쿠키 값(sid·COOKIE_SECURE=false)이면 production_cookie_secure 위반이고 종료 코드는 78 이다", () => {
		const loaded = loadConfig(
			apiSchema,
			env({
				...OAUTH_ENV,
				DATABASE_URL: "postgres://u:p@h:5432/db",
				APP_ENV: "production",
				SESSION_COOKIE_NAME: "sid",
				COOKIE_SECURE: "false",
			}),
		);
		expect(loaded.ok).toBe(false);
		if (!loaded.ok) {
			expect(loaded.error).toBeInstanceOf(ConfigError);
			expect(loaded.error.details).toMatchObject({
				violations: ["production_cookie_secure"],
			});
			expect(exitCodeFor(loaded.error)).toBe(EXIT_CODES.CONFIG);
		}
	});

	test("개발에서는 같은 개발 쿠키 값(sid·COOKIE_SECURE=false)이 통과한다", () => {
		const loaded = loadConfig(
			apiSchema,
			env({
				...OAUTH_ENV,
				DATABASE_URL: "postgres://u:p@h:5432/db",
				APP_ENV: "development",
				SESSION_COOKIE_NAME: "sid",
				COOKIE_SECURE: "false",
			}),
		);
		expect(loaded.ok).toBe(true);
	});

	test("운영에서 기본 쿠키 값(__Host-sid·COOKIE_SECURE=true)은 설정이 통과한다", () => {
		const loaded = loadConfig(
			apiSchema,
			env({
				...OAUTH_ENV,
				DATABASE_URL: "postgres://u:p@h:5432/db",
				APP_ENV: "production",
				SESSION_COOKIE_NAME: "__Host-sid",
				COOKIE_SECURE: "true",
			}),
		);
		expect(loaded.ok).toBe(true);
	});

	test("운영에서 __Host- 접두가 없으면(sid·COOKIE_SECURE=true) production_cookie_secure 위반이다", () => {
		const loaded = loadConfig(
			apiSchema,
			env({
				...OAUTH_ENV,
				DATABASE_URL: "postgres://u:p@h:5432/db",
				APP_ENV: "production",
				SESSION_COOKIE_NAME: "sid",
				COOKIE_SECURE: "true",
			}),
		);
		expect(loaded.ok).toBe(false);
		if (!loaded.ok) {
			expect(loaded.error.details).toMatchObject({
				violations: ["production_cookie_secure"],
			});
		}
	});

	test("운영에서 Secure 가 꺼진 __Host- 쿠키(__Host-sid·COOKIE_SECURE=false)이면 production_cookie_secure 위반이다", () => {
		const loaded = loadConfig(
			apiSchema,
			env({
				...OAUTH_ENV,
				DATABASE_URL: "postgres://u:p@h:5432/db",
				APP_ENV: "production",
				SESSION_COOKIE_NAME: "__Host-sid",
				COOKIE_SECURE: "false",
			}),
		);
		expect(loaded.ok).toBe(false);
		if (!loaded.ok) {
			expect(loaded.error.details).toMatchObject({
				violations: ["production_cookie_secure"],
			});
		}
	});
});

describe("ApiRoot 기동 실패", () => {
	test("R1 세션 수명 설정이 틀리면 DB 를 열기 전에 종료 코드 78 로 멈춘다", async () => {
		const { root, lines } = makeRoot(0);
		const thrown = await root.start().catch((error: unknown) => error);
		expect(exitCodeOf(thrown)).toBe(EXIT_CODES.CONFIG);
		// dbPool(phase 10)은 시작조차 하지 않았다 — 설정 검사(phase 5)가 먼저 막았다.
		const started = lines
			.filter((line) => line.msg === "component start")
			.map((line) => line.component);
		expect(started).toContain("identitySettings");
		expect(started).not.toContain("dbPool");
		expect(() => root.port).toThrow();
	});

	test("닿지 않는 DB 면 종료 코드 69 로 기동이 멈추고 포트를 열지 않는다", async () => {
		const { root, lines } = makeRoot();
		const thrown = await root.start().catch((error: unknown) => error);
		expect(exitCodeOf(thrown)).toBe(EXIT_CODES.DB_UNAVAILABLE);
		// phase 순서: config 요약이 먼저 나가고 dbPool 이 실패했으며 http 는 시작조차 하지 않았다.
		const messages = lines.map((line) => line.msg);
		expect(messages.slice(0, 2)).toEqual(["component start", "config loaded"]);
		expect(messages).toContain("component start failed");
		expect(() => root.port).toThrow();
		// 기동에 실패한 앱의 readyz 는 계속 503 이다.
		expect((await root.health.readiness()).status).toBe("fail");
		// 설정 요약 로그에 비밀 값이 실리지 않고 이름만 있다.
		const config = lines.find((line) => line.msg === "config loaded");
		expect(JSON.stringify(config)).not.toContain("SENTINEL-PW");
		expect(JSON.stringify(config)).toContain("DATABASE_URL");
	});
});
