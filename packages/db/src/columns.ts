// 모듈 스키마가 함께 쓰는 Drizzle 열 형식.
import { customType } from "drizzle-orm/pg-core";

/**
 * 객체를 그대로 드라이버에 넘기는 jsonb 열. drizzle 0.45.4 의 내장 `jsonb` 는 값을 `JSON.stringify` 한 문자열로 넘기고
 * Bun.SQL 이 jsonb 매개변수를 다시 직렬화해, 행에 객체가 아니라 JSON 문자열 스칼라가 들어간다(DV-034).
 * 직렬화를 드라이버 한 곳에서만 하도록 모든 모듈의 jsonb 열은 이것을 쓴다.
 */
export const jsonbObject = customType<{
	data: Record<string, unknown>;
	driverData: Record<string, unknown>;
}>({
	dataType: () => "jsonb",
	toDriver: (value) => value,
	fromDriver: (value) => value,
});
