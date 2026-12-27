import { useTranslations } from "next-intl";
import { Link } from "../i18n/navigation.ts";

export function SiteFooter() {
	const t = useTranslations("nav");
	return (
		<footer className="site-footer">
			<div className="wrap">
				<Link href="/privacy">{t("privacy")}</Link>
				<a href="https://github.com/1985jwlee/portpolio_backend">
					{t("repository")}
				</a>
			</div>
		</footer>
	);
}
