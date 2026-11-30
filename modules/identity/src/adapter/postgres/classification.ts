// 컬럼 보호 등급 맵 — database-schema §9(`identity` 절). 정본은 거기이고 이 맵이 코드 쪽 사본이다.
// 등급 타입은 scripts 쪽 정의라 임포트하지 않는다(경계). schema.ts 는 S2-1 이 만든다 — 그전까지 `bun run check:classification` 은
// 이 모듈을 건너뛰므로(대상은 schema.ts 가 있는 모듈) 설계 컬럼 목록과의 일치는 scripts/check-classification.test.ts 가 고정한다.
export const classification = {
	user_account: {
		id: "PSD",
		// 평문 — 유일 조회·관리자 허용목록 대조에 필요한 공개 프로필 값.
		github_id: "PII",
		login: "PII",
		display_name: "PII",
		created_at: "SYS",
		last_login_at: "SYS",
	},
	session: {
		id: "PSD",
		// SHA-256 — 토큰 원문은 저장하지 않는다.
		token_hash: "HSH",
		user_id: "PSD",
		created_at: "SYS",
		last_seen_at: "SYS",
		expires_at: "SYS",
	},
	request_key: {
		// 행위자 키 — 로그·지표 레이블 금지. 24시간 후 삭제.
		actor_key: "PSD",
		key: "SYS",
		// 비밀 키 HMAC-SHA256. 키 없는 해시는 HSH 가 아니다.
		request_hash: "HSH",
		status: "SYS",
		response_status: "SYS",
		// 재생용 원 응답 — 24시간 후 삭제.
		response_body: "PSD",
		created_at: "SYS",
	},
};
