// 컬럼 보호 등급 맵 — database-schema §9.1(identity 표). 정본은 거기이고 이 맵이 코드 쪽 사본이다.
// 모든 컬럼이 여기에 있어야 `bun run check:classification` 이 통과한다. 등급 타입은 scripts 쪽 정의라 임포트하지 않는다(경계).
export const classification = {
	user_account: {
		id: "PSD",
		github_id: "PII",
		login: "PII",
		display_name: "PII",
		created_at: "SYS",
		last_login_at: "SYS",
	},
	session: {
		id: "PSD",
		// 세션 토큰의 해시 — 원문은 저장하지 않는다.
		token_hash: "HSH",
		user_id: "PSD",
		created_at: "SYS",
		last_seen_at: "SYS",
		expires_at: "SYS",
	},
	request_key: {
		// 행위자 키 — 로그·지표 레이블 금지.
		actor_key: "PSD",
		key: "SYS",
		request_hash: "HSH",
		status: "SYS",
		response_status: "SYS",
		response_body: "PSD",
		created_at: "SYS",
	},
};
