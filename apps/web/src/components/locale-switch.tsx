"use client";

import { useLocale, useTranslations } from "next-intl";
import { Link, usePathname } from "../i18n/navigation.ts";
import { routing } from "../i18n/routing.ts";

const LABELS = { ko: "한국어", en: "English" } as const;

export function LocaleSwitch() {
	const t = useTranslations("prefs");
	const current = useLocale();
	const pathname = usePathname();
	return (
		<ul className="seg" aria-label={t("language")}>
			{routing.locales.map((locale) => (
				<li key={locale}>
					<Link
						href={pathname}
						locale={locale}
						lang={locale}
						hrefLang={locale}
						// 미리 받기가 언어 쿠키를 바꾸지 않게 한다.
						prefetch={false}
						aria-current={locale === current ? "true" : undefined}
					>
						{LABELS[locale]}
					</Link>
				</li>
			))}
		</ul>
	);
}
