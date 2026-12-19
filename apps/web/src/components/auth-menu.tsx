"use client";

import { useCallback, useEffect, useState } from "react";
import {
	loginErrorMessage,
	loginHref,
	logoutInit,
	type Me,
	parseMe,
} from "../lib/me.ts";

type State =
	| { readonly status: "loading" }
	| { readonly status: "error" }
	| { readonly status: "ready"; readonly me: Me };

async function fetchMe(): Promise<State> {
	try {
		const response = await fetch("/api/me", {
			credentials: "same-origin",
			cache: "no-store",
		});
		if (!response.ok) return { status: "error" };
		const me = parseMe(await response.json());
		return me === undefined ? { status: "error" } : { status: "ready", me };
	} catch {
		// 네트워크 단절·JSON 아님 — 화면은 오류 상태로 둔다.
		return { status: "error" };
	}
}

export function AuthMenu() {
	const [state, setState] = useState<State>({ status: "loading" });
	const [notice, setNotice] = useState<string | undefined>(undefined);

	const refresh = useCallback(async () => {
		setState(await fetchMe());
	}, []);

	useEffect(() => {
		// useSearchParams 는 Suspense 경계를 요구하므로 마운트 뒤 주소에서 직접 읽는다.
		const code = new URLSearchParams(window.location.search).get("loginError");
		setNotice(loginErrorMessage(code));
		void refresh();
	}, [refresh]);

	const logout = async () => {
		try {
			const response = await fetch("/api/auth/logout", logoutInit());
			// 401 은 이미 로그아웃된 상태 — 같은 결과이므로 재조회한다.
			if (response.ok || response.status === 401) {
				setNotice(undefined);
				await refresh();
				return;
			}
		} catch {
			// 아래 오류 문구로 이어진다.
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
				<button type="button" onClick={() => void logout()}>
					로그아웃
				</button>
			)}
			{notice === undefined ? null : (
				<span className="auth-error">{notice}</span>
			)}
		</div>
	);
}
