export type Theme = "light" | "dark";

export const THEME_COOKIE = "theme";

export function parseTheme(raw: string | undefined): Theme | undefined {
	return raw === "light" || raw === "dark" ? raw : undefined;
}

/** `document.cookie` 에 쓰는 문자열. `undefined`(시스템)는 쿠키를 지운다. */
export function themeCookie(theme: Theme | undefined): string {
	const value = theme ?? "";
	const maxAge = theme === undefined ? 0 : 31_536_000;
	return `${THEME_COOKIE}=${value}; Max-Age=${maxAge}; Path=/; SameSite=Lax`;
}
