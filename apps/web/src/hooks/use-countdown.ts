import { useEffect, useState } from "react";
import type { ApiFailure } from "../lib/api-failure.ts";

/** 429 를 받은 뒤 남은 초. 실패 객체가 바뀔 때마다 다시 센다. */
export function useCountdown(failure: ApiFailure | undefined): number {
	const [remaining, setRemaining] = useState(0);
	useEffect(() => {
		const total =
			failure?.status === 429 ? (failure.retryAfterSeconds ?? 0) : 0;
		setRemaining(total);
		if (total === 0) return;
		const until = Date.now() + total * 1000;
		const timer = setInterval(() => {
			const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
			setRemaining(left);
			if (left === 0) clearInterval(timer);
		}, 500);
		return () => clearInterval(timer);
	}, [failure]);
	return remaining;
}
