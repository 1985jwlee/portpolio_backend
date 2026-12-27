import { useTranslations } from "next-intl";
import { Link } from "../../i18n/navigation.ts";

export default function NotFound() {
	const t = useTranslations("notFound");
	return (
		<div className="stack">
			<h1>{t("title")}</h1>
			<p>
				<Link href="/">{t("home")}</Link>
			</p>
		</div>
	);
}
