"use client";

import { useTranslations } from "next-intl";
import { Link } from "../../i18n/navigation.ts";

// 예외의 메시지와 `digest` 는 화면에 쓰지 않는다.
export default function ErrorPage({ retry }: { retry: () => void }) {
	const t = useTranslations("errorPage");
	return (
		<div className="stack" role="alert">
			<h1>{t("title")}</h1>
			<p>{t("body")}</p>
			<div className="row">
				<button type="button" className="btn btn-primary" onClick={retry}>
					{t("retry")}
				</button>
				<Link href="/">{t("home")}</Link>
			</div>
		</div>
	);
}
