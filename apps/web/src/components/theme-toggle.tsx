"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { type Theme, themeCookie } from "../lib/theme.ts";

const OPTIONS = [
	["system", "themeSystem"],
	["light", "themeLight"],
	["dark", "themeDark"],
] as const;

/** 서버가 쿠키로 `<html data-theme>` 를 쓴다. 여기서는 속성과 쿠키를 함께 바꾼다. */
export function ThemeToggle({ initial }: { initial: Theme | undefined }) {
	const t = useTranslations("prefs");
	const [theme, setTheme] = useState(initial);

	const choose = (next: Theme | undefined) => {
		setTheme(next);
		if (next === undefined) {
			document.documentElement.removeAttribute("data-theme");
		} else {
			document.documentElement.setAttribute("data-theme", next);
		}
		// biome-ignore lint/suspicious/noDocumentCookie: CookieStore 는 지원하지 않는 브라우저가 있다.
		document.cookie = themeCookie(next);
	};

	return (
		<fieldset className="seg">
			<legend className="sr-only">{t("theme")}</legend>
			{OPTIONS.map(([value, label]) => (
				<label key={value}>
					<input
						type="radio"
						name="theme"
						value={value}
						checked={(theme ?? "system") === value}
						onChange={() => choose(value === "system" ? undefined : value)}
					/>
					<span>{t(label)}</span>
				</label>
			))}
		</fieldset>
	);
}
