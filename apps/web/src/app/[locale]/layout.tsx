import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { hasLocale, NextIntlClientProvider, useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { CookieNotice } from "../../components/cookie-notice.tsx";
import { Providers } from "../../components/providers.tsx";
import { SiteFooter } from "../../components/site-footer.tsx";
import { SiteHeader } from "../../components/site-header.tsx";
import { routing } from "../../i18n/routing.ts";
import { parseTheme, THEME_COOKIE } from "../../lib/theme.ts";
import "../../styles/tokens.css";
import "../../styles/app.css";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }) {
	const { locale } = await params;
	if (!hasLocale(routing.locales, locale)) return {};
	const t = await getTranslations({ locale, namespace: "meta" });
	const site = t("title");
	return {
		title: { default: site, template: `%s · ${site}` },
		description: t("description"),
	};
}

function SkipLink() {
	const t = useTranslations("nav");
	return (
		<a className="skip" href="#main">
			{t("skip")}
		</a>
	);
}

// 쿠키를 읽어 동적 렌더가 유지된다 — 프리렌더되면 요청별 nonce 가 빠진다.
export default async function LocaleLayout({
	children,
	params,
}: {
	children: ReactNode;
	params: Params;
}) {
	const { locale } = await params;
	if (!hasLocale(routing.locales, locale)) notFound();
	const jar = await cookies();
	const theme = parseTheme(jar.get(THEME_COOKIE)?.value);
	return (
		<html lang={locale} data-theme={theme}>
			<body>
				<NextIntlClientProvider>
					<Providers>
						<SkipLink />
						<SiteHeader theme={theme} />
						{jar.has("cookie_notice") ? null : <CookieNotice />}
						<main id="main" className="wrap" tabIndex={-1}>
							{children}
						</main>
						<SiteFooter />
					</Providers>
				</NextIntlClientProvider>
			</body>
		</html>
	);
}
