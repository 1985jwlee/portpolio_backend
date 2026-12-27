import { NextRequest, type NextResponse } from "next/server";
import createMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing.ts";
import { buildCsp, createNonce } from "./lib/csp.ts";

const handleLocale = createMiddleware(routing);

// 요청 헤더의 CSP 에서 Next 가 nonce 를 읽어 자기 스크립트에 붙이고, 응답 헤더에도 같은 CSP 를 싣는다.
// 언어 처리(307·통과)는 CSP 를 넣은 요청을 받아야 통과 응답이 그 요청 헤더를 그대로 넘긴다.
// process.env 를 읽지 않는다 — 개발용 unsafe-eval 분기를 두지 않는다(B9).
export default function proxy(request: NextRequest): NextResponse {
	const csp = buildCsp(createNonce());
	const headers = new Headers(request.headers);
	headers.set("content-security-policy", csp);
	const response = handleLocale(new NextRequest(request, { headers }));
	response.headers.set("content-security-policy", csp);
	return response;
}

// docs/design/01-repository-structure.md 의 matcher — api·내부 경로·정적 자원은 제외한다.
export const config = {
	matcher: ["/((?!api|healthz|readyz|metrics|_next|_vercel|.*\\..*).*)"],
};
