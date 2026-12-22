import { headers } from "next/headers";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata = {
	title: "portpolio",
	description: "포트폴리오 사이트",
};

// 요청 헤더를 읽어 동적 렌더로 만든다 — 프리렌더되면 요청별 nonce 가 빠진다.
export default async function RootLayout({
	children,
}: {
	children: ReactNode;
}) {
	await headers();
	return (
		<html lang="ko">
			<body>{children}</body>
		</html>
	);
}
