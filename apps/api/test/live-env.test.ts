// 운영 env 견본(infra/compose/live.env.example)이 api 의 운영 설정 규칙을 통과하는지 지킨다.
// 값이 빈 비밀 자리는 시험용 더미로 채운다 — 형식만 보고 의미 없는 고정 문자열이다.
import { describe, expect, test } from "bun:test";
import { loadConfig, MapEnvSource } from "@pf/config";
import { identitySettings } from "../src/compose/identity-routes.ts";
import { apiSchema } from "../src/config.ts";

const samplePath = new URL(
	"../../../infra/compose/live.env.example",
	import.meta.url,
);

const DUMMIES: Readonly<Record<string, string>> = {
	PF_IMAGE_TAG: "sha-0000000",
	PF_DEV_DB_PASSWORD: "dummy0password",
	DATABASE_URL_API: "postgres://pf_api_rw:dummy0password@postgres:5432/pf",
	DATABASE_URL_WORKER:
		"postgres://pf_worker_rw:dummy0password@postgres:5432/pf",
	DATABASE_URL_MIGRATOR:
		"postgres://pf_migrator:dummy0password@postgres:5432/pf",
	GITHUB_CLIENT_ID: "dummy-client-id",
	GITHUB_CLIENT_SECRET: "dummy-client-value",
	OAUTH_STATE_SECRET: "x".repeat(32),
	ADMIN_GITHUB_IDS: "90001",
};

/** 견본을 읽어 빈 값만 더미로 채운 맵. `override` 는 견본 값을 일시로 바꾼다(변이 시험용). */
async function sampleEnv(
	override: Readonly<Record<string, string>> = {},
): Promise<Record<string, string>> {
	const text = await Bun.file(samplePath).text();
	const env: Record<string, string> = {};
	for (const line of text.split(/\r?\n/)) {
		if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
		const at = line.indexOf("=");
		const key = line.slice(0, at).trim();
		const value = line.slice(at + 1).trim();
		env[key] = value === "" ? (DUMMIES[key] ?? "") : value;
	}
	return { ...env, ...override };
}

/** api 는 DATABASE_URL 하나를 읽는다 — compose 가 DATABASE_URL_API 를 그 이름으로 넘기는 것과 같다. */
function apiEnv(env: Record<string, string>): MapEnvSource {
	return new MapEnvSource({ ...env, DATABASE_URL: env.DATABASE_URL_API ?? "" });
}

describe("운영 env 견본", () => {
	test("api 설정 스키마와 운영 규칙(production_cookie_secure)을 통과한다", async () => {
		const loaded = loadConfig(apiSchema, apiEnv(await sampleEnv()));
		expect(loaded.ok).toBe(true);
	});

	test("identitySettings 가 throw 하지 않는다(오리진 일치·허용목록)", async () => {
		const loaded = loadConfig(apiSchema, apiEnv(await sampleEnv()));
		if (!loaded.ok) throw new Error("견본이 설정을 통과하지 못했다");
		expect(() => identitySettings(loaded.value.config)).not.toThrow();
	});

	test("견본이 운영 값을 박아 둔다 — production·Secure·__Host- 쿠키", async () => {
		const env = await sampleEnv();
		expect(env.APP_ENV).toBe("production");
		expect(env.COOKIE_SECURE).toBe("true");
		expect(env.SESSION_COOKIE_NAME?.startsWith("__Host-")).toBe(true);
	});

	test("COOKIE_SECURE=false 이면 운영 규칙이 거부한다", async () => {
		const loaded = loadConfig(
			apiSchema,
			apiEnv(await sampleEnv({ COOKIE_SECURE: "false" })),
		);
		expect(loaded.ok).toBe(false);
	});

	test("__Host- 없는 쿠키 이름이면 운영 규칙이 거부한다", async () => {
		const loaded = loadConfig(
			apiSchema,
			apiEnv(await sampleEnv({ SESSION_COOKIE_NAME: "sid" })),
		);
		expect(loaded.ok).toBe(false);
	});

	test("리다이렉트 오리진이 PUBLIC_ORIGIN 과 다르면 identitySettings 가 거부한다", async () => {
		const loaded = loadConfig(
			apiSchema,
			apiEnv(
				await sampleEnv({
					GITHUB_REDIRECT_URI: "https://other.example/api/auth/github/callback",
				}),
			),
		);
		if (!loaded.ok) throw new Error("스키마는 통과해야 한다");
		expect(() => identitySettings(loaded.value.config)).toThrow();
	});
});
