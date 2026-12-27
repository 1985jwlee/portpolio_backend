import { useEffect, useState } from "react";

const TICK_MS = 60_000;

/** 상대 시간의 기준. 첫 렌더는 서버가 그린 시각이라야 하이드레이션이 맞는다. */
export function useClock(renderedAt: number): number {
	const [now, setNow] = useState(renderedAt);
	useEffect(() => {
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), TICK_MS);
		return () => clearInterval(timer);
	}, []);
	return now;
}
