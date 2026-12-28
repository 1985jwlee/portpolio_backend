import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { Link } from "../../i18n/navigation.ts";

// 404 제목은 `[...rest]/page.tsx` 의 `generateMetadata` 와 함께 있어야 나온다.
export async function generateMetadata() {
	const t = await getTranslations("notFound");
	return { title: t("title") };
}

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
