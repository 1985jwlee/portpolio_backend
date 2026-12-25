// web 서버 쪽 설정 — api 를 부르는 내부 주소 하나. 키의 정본은 docs/design/01-repository-structure.md §8 이다.
import {
	defineSchema,
	field,
	loadConfig,
	type MapEnvSource,
	ProcessEnvSource,
} from "@pf/config";

const webSchema = defineSchema({
	API_INTERNAL_URL: field.url({ default: "http://api:3001" }),
});

/** 환경 원천에서 읽는다 — 값이 URL 이 아니면 던진다. */
export function readApiInternalUrl(
	source: MapEnvSource | ProcessEnvSource,
): string {
	const loaded = loadConfig(webSchema, source);
	if (!loaded.ok) {
		throw loaded.error;
	}
	return loaded.value.config.API_INTERNAL_URL;
}

let cached: string | undefined;

// 모듈을 읽는 시점이 아니라 처음 부를 때 읽는다 — `next build` 가 라우트 모듈을 실행한다.
export function apiInternalUrl(): string {
	cached ??= readApiInternalUrl(new ProcessEnvSource());
	return cached;
}
