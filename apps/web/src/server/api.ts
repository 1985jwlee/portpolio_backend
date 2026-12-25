// 서버에서 쓰는 api 클라이언트. 서버 컴포넌트에서 `/api/me` 를 부르지 않는다 — 요청마다 버려지는 익명 세션이 생긴다.
import { treaty } from "@elysiajs/eden";
import type { App } from "@pf/api/app";
import type { ApiClient } from "../lib/api.ts";
import { apiInternalUrl } from "./config.ts";

export function serverApi(baseUrl: string = apiInternalUrl()): ApiClient {
	return treaty<App>(baseUrl, { parseDate: false }).api;
}
