import { useLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { PrivacyEn } from "../../../content/privacy/en.tsx";
import { PrivacyKo } from "../../../content/privacy/ko.tsx";

export async function generateMetadata() {
	const t = await getTranslations("nav");
	return { title: t("privacy") };
}

export default function PrivacyPage() {
	return useLocale() === "ko" ? <PrivacyKo /> : <PrivacyEn />;
}
