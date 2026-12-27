import { useLocale } from "next-intl";
import { PrivacyEn } from "../../../content/privacy/en.tsx";
import { PrivacyKo } from "../../../content/privacy/ko.tsx";

export default function PrivacyPage() {
	return useLocale() === "ko" ? <PrivacyKo /> : <PrivacyEn />;
}
