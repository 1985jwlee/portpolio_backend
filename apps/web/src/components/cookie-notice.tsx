"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Link } from "../i18n/navigation.ts";

/** 동의를 묻지 않고 알리기만 한다. 닫음은 쿠키로 기억하고 서버가 다음부터 그리지 않는다. */
export function CookieNotice() {
	const t = useTranslations("cookieNotice");
	const [closed, setClosed] = useState(false);
	if (closed) return null;

	const confirm = () => {
		// biome-ignore lint/suspicious/noDocumentCookie: CookieStore 는 지원하지 않는 브라우저가 있다.
		document.cookie = "cookie_notice=1; Max-Age=31536000; Path=/; SameSite=Lax";
		setClosed(true);
		document.getElementById("main")?.focus();
	};

	return (
		<section className="wrap cookie-notice" aria-label={t("label")}>
			<p>
				{t("text")} <Link href="/privacy">{t("more")}</Link>
			</p>
			<button type="button" className="btn btn-secondary" onClick={confirm}>
				{t("confirm")}
			</button>
		</section>
	);
}
