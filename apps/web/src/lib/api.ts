// 브라우저에서 쓰는 api 클라이언트. `App` 은 타입으로만 가져온다(B8-web-api).
import { type Treaty, treaty } from "@elysiajs/eden";
import type { App } from "@pf/api/app";

export type ApiClient = Treaty.Create<App>["api"];

export function browserApi(): ApiClient {
	return treaty<App>(window.location.origin, {
		// 날짜 모양 문자열을 `Date` 로 바꾸지 않는다 — 타입은 string 이다.
		parseDate: false,
		fetch: { credentials: "same-origin", cache: "no-store" },
	}).api;
}
