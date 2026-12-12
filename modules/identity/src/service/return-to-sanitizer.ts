// 로그인 후 돌아갈 경로 정화 — 오픈 리다이렉트를 막는다. 안전하지 않으면 "/" 로 바꾼다.
const FALLBACK = "/";
const MAX_LENGTH = 2048;

export class ReturnToSanitizer {
	sanitize(raw: string | undefined): string {
		if (raw === undefined || raw === "") {
			return FALLBACK;
		}
		// 같은 출처의 절대 경로만 받는다. `//host`·`/\host` 는 브라우저가 다른 출처로 읽는다.
		if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) {
			return FALLBACK;
		}
		// 탭·개행은 브라우저가 지워 `/\t/evil` 이 `//evil` 이 되므로 제어문자를 모두 막는다.
		if (/\p{Cc}/u.test(raw) || raw.length > MAX_LENGTH) {
			return FALLBACK;
		}
		return raw;
	}
}
