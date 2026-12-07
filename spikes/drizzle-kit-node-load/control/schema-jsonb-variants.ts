// 추출기 자체 점검 — run.ts 가 생성 SQL 에서 jsonb 열을 뽑는 정규식이 이름·형식 변형을 놓치지 않는지 본다(리뷰 8차).
// 실제 모듈 스키마에는 jsonb 열이 하나씩뿐이라 정규식의 구멍이 드러나지 않는다 — 숫자·대문자 이름, NOT NULL, 배열을 한 표에 모아 둔다.
// 이 표는 저장소의 마이그레이션이 아니라 drizzle-kit 에 먹이는 입력일 뿐이고, run.ts 는 이 스키마에서 나온 열이 EXPECTED_VARIANTS 와 정확히 같아야 PASS 로 본다.
import { jsonb, pgSchema } from "drizzle-orm/pg-core";

export const variants = pgSchema("probe").table("variants", {
	plain: jsonb("plain"),
	notNull: jsonb("not_null").notNull(),
	withDigit: jsonb("payload_v2"),
	mixedCase: jsonb("responseBody"),
	list: jsonb("arr").array(),
});
