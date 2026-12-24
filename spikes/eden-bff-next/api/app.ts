// ADR-055 의 계약 모양을 흉내 낸 작은 api. 핸들러는 Response 가 아니라 값을 반환한다(타입이 살아야 한다).
import { Elysia, t } from "elysia";

const WEB_ORIGIN = "http://127.0.0.1:4100";
const names = new Map<string, string>();
const sidOf = (cookie: string | null) => cookie?.match(/(?:^|; )sid=([^;]+)/)?.[1];

export const createApp = () =>
	new Elysia()
		.get("/api/me", ({ request, set }) => {
			let sid = sidOf(request.headers.get("cookie"));
			if (sid === undefined) {
				sid = crypto.randomUUID();
				set.headers["set-cookie"] = `sid=${sid}; Path=/; HttpOnly; SameSite=Lax`;
			}
			const kind: "anonymous" | "user" = names.has(sid) ? "user" : "anonymous";
			return {
				kind,
				displayName: names.get(sid) ?? "익명",
				checkedAt: new Date().toISOString(),
			};
		})
		.put(
			"/api/me/profile",
			({ request, body, status }) => {
				if (request.headers.get("origin") !== WEB_ORIGIN)
					return status(403, { error: { code: "origin_mismatch" } });
				const sid = sidOf(request.headers.get("cookie"));
				if (sid === undefined)
					return status(401, { error: { code: "unauthorized" } });
				if (request.headers.get("idempotency-key") === null)
					return status(400, { error: { code: "invalid" } });
				names.set(sid, body.displayName);
				return { me: { displayName: body.displayName } };
			},
			{ body: t.Object({ displayName: t.String({ minLength: 2 }) }) },
		)
		.post("/api/auth/logout", ({ request, set }) => {
			const sid = sidOf(request.headers.get("cookie"));
			if (sid !== undefined) names.delete(sid);
			set.headers["set-cookie"] = [
				"sid=; Path=/; Max-Age=0",
				"oauth=; Path=/api/auth; Max-Age=0",
			];
			return { ok: true };
		})
		.get("/api/entries", () => ({ createdAt: "2026-12-24T00:00:00.000Z" }))
		.get("/api/limited", ({ status, set }) => {
			set.headers["retry-after"] = "7";
			set.headers["ratelimit-limit"] = "5";
			set.headers["ratelimit-remaining"] = "0";
			set.headers["ratelimit-reset"] = "60";
			return status(429, { error: { code: "rate_limited" } });
		});

export type App = ReturnType<typeof createApp>;
