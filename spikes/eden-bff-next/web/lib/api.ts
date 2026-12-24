// 브라우저가 쓰는 Eden 클라이언트. 같은 출처(web)를 부르고 타입은 api 앱에서 온다(type-only).
import { treaty } from "@elysiajs/eden";
import type { App } from "../../api/app.ts";

export const { api } = treaty<App>(
	typeof window === "undefined" ? "http://unused.invalid" : window.location.origin,
	{ parseDate: false },
);
