"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api.ts";

type Me = NonNullable<Awaited<ReturnType<typeof api.me.get>>["data"]>;

export function useMe() {
	const [me, setMe] = useState<Me | null>(null);
	const refresh = useCallback(async () => {
		setMe((await api.me.get()).data);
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
		await refresh();
		return result.status;
	};
	const limited = async () => {
		const result = await api.limited.get();
		return `${result.status} ${result.response.headers.get("retry-after")}`;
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
