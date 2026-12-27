import type ko from "../messages/ko.json";
import type { routing } from "./routing.ts";

declare module "next-intl" {
	interface AppConfig {
		Locale: (typeof routing.locales)[number];
		Messages: typeof ko;
	}
}
