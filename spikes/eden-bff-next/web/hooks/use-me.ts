"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api.ts";

type Me = NonNullable<Awaited<ReturnType<typeof api.me.get>>["data"]>;

// 조회에 실패했고 아는 값도 없을 때. 15-web: 조용히 비로그인 상태로 둔다.
const SIGNED_OUT: Me = { kind: "anonymous", displayName: "", checkedAt: "" };

export function useMe() {
	const [me, setMe] = useState<Me | null>(null);
	const refresh = useCallback(async () => {
		const { data } = await api.me.get();
		// 실패하면 마지막 값을 유지한다. null(loading)로 되돌리지 않는다.
		setMe((previous) => data ?? previous ?? SIGNED_OUT);
	}, []);
	useEffect(() => {
		void refresh();
	}, [refresh]);

	const rename = async (displayName: string) => {
		const result = await api.me.profile.put(
			{ displayName },
			{ headers: { "idempotency-key": crypto.randomUUID() } },
		);
		await refresh();
		return result.status;
	};
	const logout = async () => {
		const result = await api.auth.logout.post();
		// 다음 조회가 실패해도 로그인된 값이 남지 않게 한다.
		if (result.status === 200) setMe(SIGNED_OUT);
		await refresh();
		return result.status;
	};
	const limited = async () => {
		const result = await api.limited.get();
		const { headers } = result.response;
		const quota = ["limit", "remaining", "reset"].map((n) => headers.get(`ratelimit-${n}`)).join("/");
		return `${result.status} ${headers.get("retry-after")} ${quota}`;
	};
	return { me, rename, logout, limited };
}

// 타입이 any 로 새면 아래 지시가 "쓰이지 않음" 오류가 되어 next build 가 실패한다.
export function typeGuards() {
	// @ts-expect-error displayName 은 문자열이다
	void api.me.profile.put({ displayName: 1 });
	// @ts-expect-error 없는 경로
	void api.nope.get();
	const wrong = async () => {
		// @ts-expect-error kind 는 "anonymous" | "user" 다
		const kind: number | undefined = (await api.me.get()).data?.kind;
		return kind;
	};
	return wrong;
}
