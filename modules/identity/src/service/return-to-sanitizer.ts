// 로그인 후 돌아갈 경로 정화 — 오픈 리다이렉트를 막는다. 안전하지 않으면 "/" 로 바꾼다.
// URL 파서가 정규화로 모양을 바꾸는 값(점 세그먼트·`\`·퍼센트 인코딩이 필요한 문자)은 받지 않는다.
// 브라우저의 `location.pathname + search` 는 이미 정규형이라 정상 값은 그대로 통과한다.
const FALLBACK = "/";
// state 쿠키 4KB 안에 들게 하는 상한이다 — 봉인은 UTF-8 → base64url 이라 UTF-16 길이가 아니라 바이트로 잰다.
const MAX_BYTES = 2048;
// 상대 경로를 URL 로 풀 때만 쓰는 자리표시 출처.
const PLACEHOLDER_ORIGIN = "http://placeholder.invalid";

const encoder = new TextEncoder();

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
		// 길이 검사는 파싱 앞에 둔다 — 거대한 입력을 파서에 넘기지 않기 위해서다.
		if (/\p{Cc}/u.test(raw) || encoder.encode(raw).length > MAX_BYTES) {
			return FALLBACK;
		}
		return isNormalizationFixedPoint(raw) ? raw : FALLBACK;
	}
}

/** 파서가 경로·쿼리·해시를 바꾸지 않고 같은 출처로 푸는 값인가 — 소비자가 다시 파싱해도 같은 값이 나온다. */
function isNormalizationFixedPoint(raw: string): boolean {
	let url: URL;
	try {
		url = new URL(raw, PLACEHOLDER_ORIGIN);
	} catch {
		return false;
	}
	return (
		url.origin === PLACEHOLDER_ORIGIN &&
		`${url.pathname}${url.search}${url.hash}` === raw
	);
}
