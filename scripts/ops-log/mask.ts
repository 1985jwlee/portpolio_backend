// 운영 로그 마스킹 — 공개 저장소의 이슈에 실리는 문자열에서 값 패턴을 자리표시자로 바꾼다(A6).
// 앱 모듈(관측 `Redactor`)을 import 하지 않는다: 위협 모델이 다르고 `arch` 규칙이 막는다. 값 패턴 기준선만 옮겨 왔다.
// 잔여 검사는 이 파일에 두지 않는다 — 마스킹이 놓친 것을 같은 패턴으로 다시 찾으면 같이 놓친다(`scan.ts`).

const OCTET = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";

type Rule = readonly [RegExp, string];

// 순서가 의미를 가진다: 연결 문자열 → 토큰 → 쿠키 → 쿼리 값 → 긴 토큰 → 이메일 → IP → 숫자열.
// 뒤 규칙이 앞 규칙의 자리표시자(`<…>`)를 건드리지 않도록 자리표시자에는 숫자·긴 영숫자가 없다.
const RULES: readonly Rule[] = [
	[/[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@\S*/gi, "<db-url>"],
	[/\b(?:postgres(?:ql)?|mysql|redis|mongodb(?:\+srv)?):\/\/\S+/gi, "<db-url>"],
	[/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "<token>"],
	[/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{16,}/g, "<token>"],
	[/\b(set-cookie|cookie)\s*[:=]\s*[^\n"]+/gi, "$1: <cookie>"],
	[
		/\b((?:__Host-|__Secure-)?(?:sid|oauth|pf_oauth))=[^\s;,"]+/gi,
		"$1=<cookie>",
	],
	[/\b(code|state)=[^&\s"';]+/gi, "$1=<token>"],
	// 16진 또는 숫자를 하나 이상 품은 32자 이상 base64url — 숫자 없는 긴 식별자(상수 이름 등)는 건드리지 않는다.
	[
		/(?<![A-Za-z0-9_-])(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])/g,
		"<token>",
	],
	[/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>"],
	[
		/(?<![\w:.])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{0,4}::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?)(?![\w:])/gi,
		"<ip>",
	],
	[new RegExp(`(?<![\\d.])${OCTET}(?:\\.${OCTET}){3}(?![\\d.])`, "g"), "<ip>"],
	[/\d{4,}/g, "<num>"],
];

// 인코딩된 쿼리 값(`%3D` 등)을 패턴이 보게 한 번 푼다.
// 줄 전체가 아니라 `%XX` 묶음 단위로 푼다 — 떠돌이 `%` 하나(`100%`)가 줄 전체의 디코딩을 끄지 않게 한다.
// 묶음이 잘못된 인코딩이면 그 묶음만 원문 그대로 둔다.
function percentDecodeOnce(text: string): string {
	return text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
		try {
			return decodeURIComponent(run);
		} catch {
			return run;
		}
	});
}

/** 값 패턴을 자리표시자로 바꾼 문자열을 돌려준다. 시각 필드는 호출자가 미리 떼어 낸다. */
export function maskText(text: string): string {
	let result = percentDecodeOnce(text);
	for (const [pattern, placeholder] of RULES) {
		result = result.replace(pattern, placeholder);
	}
	return result;
}
