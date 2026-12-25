"use client";

import { useEffect, useState } from "react";
import { useMe } from "../hooks/use-me.ts";
import { loginErrorMessage, loginHref } from "../lib/me.ts";

export function AuthMenu() {
	const { state, refresh, logout } = useMe();
	const [notice, setNotice] = useState<string | undefined>(undefined);

	useEffect(() => {
		// useSearchParams 는 Suspense 경계를 요구하므로 마운트 뒤 주소에서 직접 읽는다.
		const code = new URLSearchParams(window.location.search).get("loginError");
		setNotice(loginErrorMessage(code));
	}, []);

	const onLogout = async () => {
		if (await logout()) {
			setNotice(undefined);
			await refresh();
			return;
		}
		setNotice("로그아웃에 실패했습니다. 잠시 뒤 다시 시도해 주세요.");
	};

	if (state.status === "loading")
		return <div className="auth-menu">확인하는 중…</div>;
	if (state.status === "error") {
		return (
			<div className="auth-menu auth-error">
				로그인 상태를 확인하지 못했습니다.
				{notice === undefined ? null : (
					<span className="auth-error">{notice}</span>
				)}
			</div>
		);
	}
	const { me } = state;
	return (
		<div className="auth-menu">
			<span>{me.displayName}</span>
			{me.isAdmin ? <span>(관리자)</span> : null}
			{me.kind === "anonymous" ? (
				<a href={loginHref("/")}>GitHub로 로그인</a>
			) : (
				<button type="button" onClick={() => void onLogout()}>
					로그아웃
				</button>
			)}
			{notice === undefined ? null : (
				<span className="auth-error">{notice}</span>
			)}
		</div>
	);
}
