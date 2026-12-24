import { Elysia } from "elysia";
import { treaty } from "@elysiajs/eden";
const app = new Elysia()
  .get("/d", () => ({ at: "2026-12-24T00:00:00.000Z" }))
  .get("/r", () => { const h = new Headers({ location: "http://elsewhere.invalid/x" }); h.append("set-cookie","a=1; Path=/"); h.append("set-cookie","b=2; Path=/"); return new Response(null,{status:302,headers:h}); })
  .get("/h", ({ request }) => Object.fromEntries(request.headers))
  .get("/e", () => new Response(JSON.stringify({error:{code:"x"}}),{status:429,headers:{"content-type":"application/json","retry-after":"3"}}))
  .post("/p", ({ request }) => request.headers.get("content-type"))
  .listen(0);
const base = `http://127.0.0.1:${app.server!.port}`;
const api = treaty<typeof app>(base);
const d = await api.d.get(); console.log("date:", d.data?.at, typeof d.data?.at, (d.data?.at as unknown) instanceof Date);
const api2 = treaty<typeof app>(base, { parseDate: false } as never);
const d2 = await api2.d.get(); console.log("parseDate:false ->", typeof d2.data?.at);
const r = await api.r.get({ fetch: { redirect: "manual" } }); console.log("redirect:", r.status, r.response.headers.get("location"), JSON.stringify(r.response.headers.getSetCookie()));
const h = await api.h.get({ headers: { cookie: "s=1", origin: "https://public.example", "x-request-id": "rid" } }); console.log("headers:", JSON.stringify(h.data));
const e = await api.e.get(); console.log("error:", e.status, JSON.stringify(e.error?.value), e.response.headers.get("retry-after"), e.data);
const p = await api.p.post({}); console.log("post ct:", p.data);
const down = treaty<typeof app>("http://127.0.0.1:1");
try { const x = await down.d.get(); console.log("down:", x.status, String(x.error?.value)); } catch (err) { console.log("down throws:", (err as Error).message); }
const form = await api.p.post({}, { headers: { "content-type": "text/plain" } }); console.log("post ct override:", form.data);
app.stop();
