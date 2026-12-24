import { Elysia, t } from "elysia";
const sub = () => new Elysia()
  .get("/api/raw", async () => new Response(JSON.stringify({ a: 1 }), { headers: { "content-type": "application/json" } }))
  .get("/api/typed", async () => ({ kind: "anonymous" as "anonymous" | "user", displayName: "x" }))
  .put("/api/me/profile", async ({ body }) => ({ me: body }), { body: t.Object({ displayName: t.String() }) })
  .get("/api/schema", async () => new Response("{}"), { response: t.Object({ a: t.Number() }) });
export const createApp = () => new Elysia().onError(() => new Response("e", { status: 500 })).use(sub());
export type App = ReturnType<typeof createApp>;
