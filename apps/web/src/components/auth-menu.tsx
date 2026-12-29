"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useMe } from "../hooks/use-me.ts";
import { loginErrorKey, loginHref } from "../lib/me.ts";
import { ProfileDialog } from "./profile-dialog.tsx";
import { UserName } from "./user-name.tsx";

export function AuthMenu() {
	const t = useTranslations("auth");
	const { state, logout } = useMe();
	// 로케일 접두를 포함한 경로 — 로그인하고 같은 화면으로 돌아온다.
	const pathname = usePathname();
	const [notice, setNotice] = useState<
		"loginCancelled" | "loginFailed" | "logoutFailed" | undefined
	>(undefined);

	useEffect(() => {
		// useSearchParams 는 Suspense 경계를 요구하므로 마운트 뒤 주소에서 직접 읽는다.
		const code = new URLSearchParams(window.location.search).get("loginError");
		setNotice(loginErrorKey(code));
	}, []);

	const onLogout = async () => {
		if (await logout()) {
			// 내 정보·내 글 표시·보낸 글을 한 번에 초기화한다.
			window.location.reload();
			return;
		}
		setNotice("logoutFailed");
	};

	const noticeText =
		notice === undefined ? null : (
			<span className="err" role="alert">
				{t(notice)}
			</span>
		);
	if (state.status === "loading")
		return <div className="auth-menu">{t("checking")}</div>;
	if (state.status === "error") {
		return (
			<div className="auth-menu">
				<span className="err">{t("unknown")}</span>
				{noticeText}
			</div>
		);
	}
	const { me } = state;
	return (
		<div className="auth-menu">
			<UserName name={me.displayName} guest={me.kind === "anonymous"} />
			{me.isAdmin ? <span>{t("admin")}</span> : null}
			<ProfileDialog
				currentName={me.displayName}
				canOpen={me.kind === "user"}
			/>
			{me.kind === "anonymous" ? (
				<a href={loginHref(pathname)}>{t("login")}</a>
			) : (
				<button
					type="button"
					className="btn btn-ghost"
					onClick={() => void onLogout()}
				>
					{t("logout")}
				</button>
			)}
			{noticeText}
		</div>
	);
}
