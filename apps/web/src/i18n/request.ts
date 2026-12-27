import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import en from "../messages/en.json";
import ko from "../messages/ko.json";
import { routing } from "./routing.ts";

export default getRequestConfig(async ({ requestLocale }) => {
	const requested = await requestLocale;
	const locale = hasLocale(routing.locales, requested)
		? requested
		: routing.defaultLocale;
	// `now` 는 주지 않는다 — 상대 시간의 기준은 방명록이 직접 넘긴다.
	return {
		locale,
		timeZone: "Asia/Seoul",
		messages: locale === "ko" ? ko : en,
	};
});
