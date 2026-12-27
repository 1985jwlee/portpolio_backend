"use client";

// 레이아웃까지 실패한 경우 — 번역·토큰·Query 에 기대지 않는다.
export default function GlobalError() {
	return (
		<html lang="en">
			<body>
				<h1>Something went wrong</h1>
				<p lang="ko">문제가 생겼습니다. 잠시 뒤 다시 시도해 주세요.</p>
				<p>Please try again shortly.</p>
				<a href="/">Home / 홈</a>
			</body>
		</html>
	);
}
