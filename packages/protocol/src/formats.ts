// TypeBox `format` 검증기 등록(F16 §12.4). 서버·시험이 같은 검증기를 쓰도록 이 파일을 임포트하면 등록된다.
import { FormatRegistry } from "@sinclair/typebox";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// 03: 시각은 ISO 8601 UTC 문자열이다 — 오프셋 표기는 받지 않는다.
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;

export function isUuid(value: string): boolean {
	return UUID.test(value);
}

export function isDateTime(value: string): boolean {
	return DATE_TIME.test(value) && !Number.isNaN(Date.parse(value));
}

// 무조건 등록한다 — 계약의 검증기가 이긴다. 같은 함수를 다시 등록하는 것은 무해하다(멱등).
// 예전에는 `Has` 로 가드했으나, Elysia 도 같은 이름을 `Has` 가드로 등록해(type-system/format) 먼저 임포트된 쪽이 이겼다.
// 같은 프로세스에서 Elysia 가 먼저 로드되면(시험의 --randomize, 서버가 protocol 을 임포트하게 된 뒤) 이 검증기가 조용히 무시돼 F16 §12.4 가 깨진다.
// Elysia 는 가드가 있어 이 파일 뒤에 로드돼도 덮어쓰지 않는다.
FormatRegistry.Set("uuid", isUuid);
FormatRegistry.Set("date-time", isDateTime);
