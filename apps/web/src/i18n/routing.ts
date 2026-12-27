import { defineRouting } from "next-intl/routing";

export const routing = defineRouting({
	locales: ["ko", "en"],
	defaultLocale: "en",
	localePrefix: "always",
	// 검색 메타는 아직 내지 않는다.
	alternateLinks: false,
	localeCookie: { maxAge: 31_536_000 },
});
