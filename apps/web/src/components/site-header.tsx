import { useTranslations } from "next-intl";
import { Link } from "../i18n/navigation.ts";
import type { Theme } from "../lib/theme.ts";
import { AuthMenu } from "./auth-menu.tsx";
import { LocaleSwitch } from "./locale-switch.tsx";
import { ThemeToggle } from "./theme-toggle.tsx";

export function SiteHeader({ theme }: { theme: Theme | undefined }) {
	const t = useTranslations("nav");
	return (
		<header className="site-header">
			<div className="wrap">
				<Link href="/" className="brand">
					portpolio
				</Link>
				<nav className="nav" aria-label={t("label")}>
					<Link href="/">{t("home")}</Link>
					<Link href="/guestbook">{t("guestbook")}</Link>
				</nav>
				<div className="header-tools">
					<LocaleSwitch />
					<ThemeToggle initial={theme} />
					<AuthMenu />
				</div>
			</div>
		</header>
	);
}
