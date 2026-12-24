import { treaty } from "@elysiajs/eden";
import type { App } from "./app.ts";
const api = treaty<App>("http://x");
type Is<T> = 0 extends 1 & T ? "any" : T;
const raw = await api.api.raw.get();
const typed = await api.api.typed.get();
const put = await api.api.me.profile.put({ displayName: "n" });
const schema = await api.api.schema.get();
export const R: null = null as unknown as { raw: Is<typeof raw.data>; typed: Is<typeof typed.data>; put: Is<typeof put.data>; schema: Is<typeof schema.data> };
// wrong body must fail
api.api.me.profile.put({ displayName: 1 });
