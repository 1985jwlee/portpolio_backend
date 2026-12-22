// api 의 설정 스키마 — 공통(APP_ENV·LOG_LEVEL) + 공유 필드 가운데 api 가 쓰는 것 + api 전용 키.
// 키의 정본은 docs/design/01-repository-structure.md §8 이다. 다른 키(OAuth 등)는 그것을 쓰는 행이 더한다.
import {
	baseSchema,
	type ConfigOf,
	defineSchema,
	field,
	fields,
	mergeSchemas,
} from "@pf/config";

export const apiSchema = mergeSchemas(
	baseSchema,
	defineSchema({
		DATABASE_URL: fields.DATABASE_URL,
		// GitHub 로그인(S2-3) — 비어 있으면 기동하지 못한다(종료 코드 78).
		PUBLIC_ORIGIN: fields.PUBLIC_ORIGIN,
		GITHUB_CLIENT_ID: fields.GITHUB_CLIENT_ID,
		GITHUB_CLIENT_SECRET: fields.GITHUB_CLIENT_SECRET,
		GITHUB_REDIRECT_URI: fields.GITHUB_REDIRECT_URI,
		OAUTH_STATE_SECRET: fields.OAUTH_STATE_SECRET,
		// 관리자 지정(S2-4) — 비어 있으면 기동하지 못한다(종료 코드 78).
		ADMIN_GITHUB_IDS: fields.ADMIN_GITHUB_IDS,
		SESSION_COOKIE_NAME: fields.SESSION_COOKIE_NAME,
		COOKIE_SECURE: fields.COOKIE_SECURE,
		SESSION_TTL_DAYS: fields.SESSION_TTL_DAYS,
		API_PORT: field.int({ default: 3001 }),
		// 종료 신호 뒤 readyz 503 으로 새 트래픽이 빠지길 기다리는 시간(ms). 0 이면 기다리지 않는다 — 로드밸런서 확인 주기를 측정한 뒤 정한다(DV-036).
		DRAIN_DELAY_MS: field.int({ default: 0 }),
	}),
	[
		// 운영에서는 Secure 쿠키와 __Host- 접두를 함께 요구한다(F16 §7.2). 개발 값(sid·false)이 운영에 섞여 기동하는 것을 막는다.
		{
			id: "production_cookie_secure",
			check: (config) =>
				config.APP_ENV !== "production" ||
				(config.COOKIE_SECURE &&
					config.SESSION_COOKIE_NAME.startsWith("__Host-")),
		},
	],
);

export type ApiConfig = ConfigOf<typeof apiSchema>;
