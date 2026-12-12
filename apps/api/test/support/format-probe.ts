// TD-11 서브프로세스 프로브 — 시험이 아니다. ApiRoot 와 elysia 만 임포트한다(@pf/protocol·@pf/testkit 을 직접 임포트하면 판정이 무의미하다).
// 오프셋·공백·Z 세 date-time 본문의 상태와 오류 코드를 JSON 한 줄로 출력한다.
import { SecretString } from "@pf/config";
import { t } from "elysia";
import { ApiRoot } from "../../src/compose/root.ts";
import { oauthTestConfig } from "./oauth-config.ts";

const root = new ApiRoot({
	config: {
		APP_ENV: "test",
		LOG_LEVEL: "error",
		DATABASE_URL: new SecretString("postgres://u:pw@127.0.0.1:1/none"),
		API_PORT: 0,
		DRAIN_DELAY_MS: 0,
		...oauthTestConfig,
		SESSION_COOKIE_NAME: "sid",
		COOKIE_SECURE: false,
		SESSION_TTL_DAYS: 7,
	},
	clock: { now: () => new Date("2026-11-26T00:00:00.000Z") },
	ids: { next: () => "00000000-0000-7000-8000-000000000001" },
	faults: { hit: async () => undefined },
	sink: { write: () => undefined },
});
root.app.post("/probe", () => "ok", {
	body: t.Object({ at: t.String({ format: "date-time" }) }),
});

const values = {
	offset: "2026-01-01T00:00:00+09:00",
	space: "2026-01-01 00:00:00Z",
	z: "2026-01-01T00:00:00Z",
};
const out: Record<string, { status: number; code: string | null }> = {};
for (const [name, at] of Object.entries(values)) {
	const response = await root.handle(
		new Request("http://localhost/probe", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ at }),
		}),
	);
	const body = response.ok
		? null
		: ((await response.json()) as { error: { code: string } });
	out[name] = { status: response.status, code: body?.error.code ?? null };
}
console.log(JSON.stringify(out));
