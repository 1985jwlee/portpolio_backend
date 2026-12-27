import { useTranslations } from "next-intl";
import { Link } from "../../i18n/navigation.ts";

export default function Page() {
	const t = useTranslations("home");
	return (
		<div className="stack">
			<h1>portpolio</h1>
			<p>{t("intro")}</p>
			<p>
				<Link href="/guestbook">{t("toGuestbook")}</Link>
			</p>
		</div>
	);
}
