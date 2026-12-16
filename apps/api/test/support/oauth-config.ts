// 시험용 GitHub·OAuth 설정 — 설정 리터럴(`ApiConfig`)에 펼쳐 넣는다. 값은 자리표시자다(비밀 아님).
import { SecretString } from "@pf/config";

export const oauthTestConfig = {
	PUBLIC_ORIGIN: "http://localhost:8080",
	GITHUB_CLIENT_ID: "test-client-id",
	GITHUB_CLIENT_SECRET: new SecretString("test-client-secret"),
	GITHUB_REDIRECT_URI: "http://localhost:8080/api/auth/github/callback",
	// OAUTH_STATE_SECRET 은 32바이트 이상이어야 한다(minBytes).
	OAUTH_STATE_SECRET: new SecretString("0123456789abcdef0123456789abcdef"),
	// 관리자 허용목록 — 시험 사용자(4242 등)의 숫자 ID 와 겹치지 않는 값이다.
	ADMIN_GITHUB_IDS: [90001],
} as const;
