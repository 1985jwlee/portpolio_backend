// 독립 잔여 검사 — 마스킹을 통과한 문자열에 비밀이 남았는지 본다(RT-1, fail closed).
// `mask.ts` 를 import 하지 않고 패턴도 공유하지 않는다. 같은 규칙으로 다시 찾으면 마스킹이 놓친 것을 똑같이 놓친다.
// 판정 축이 다르다: 마스킹은 "알려진 모양을 바꾼다", 이 검사는 "디코딩한 뒤에도 비밀로 보이는 것이 남았는가"를 본다.
// 결과는 규칙 이름만 돌려준다 — 값을 돌려주면 이 검사가 새 유출 경로가 된다.

/** 20자 이상 토막의 샤논 엔트로피(bit/char) 문턱. 시험이 값을 고정한다. */
export const ENTROPY_THRESHOLD = 3.5;

const DECODE_DEPTH = 2;
// 후보 폭주(악의적 입력)로 검사가 느려지지 않게 하는 상한.
const MAX_VARIANTS = 200;

const SECRET_KEYS =
	"token|secret|password|passwd|cookie|session|sid|authorization|bearer|code|state|key|dsn";
// `err.code` 처럼 점 뒤의 키는 로그 필드 이름이지 값 이름이 아니라 제외한다.
const KEYWORD_VALUE = new RegExp(
	`(?<![A-Za-z0-9_.])(?:${SECRET_KEYS})\\b["']?\\s*[:=]\\s*["']?([^\\s"',;&]+)`,
	"gi",
);
const RUN = /[A-Za-z0-9+_=-]{20,}/g;
const CREDENTIAL_URL = /[a-z][a-z0-9+.-]*:\/\/[^\s/@]*@/i;
const KNOWN_PREFIX =
	/\b(?:gh[pousr]_|github_pat_|sk-|xox[bap]-|AKIA)[A-Za-z0-9_-]{8,}/;
const BEARER = /\bBearer\s+[A-Za-z0-9\-._~+/]{8,}/i;

function isPlaceholder(value: string): boolean {
	return (
		value.startsWith("<") ||
		value.startsWith("[redacted]") ||
		value.startsWith("fp:")
	);
}

function shannonEntropy(text: string): number {
	const counts = new Map<string, number>();
	for (const ch of text) {
		counts.set(ch, (counts.get(ch) ?? 0) + 1);
	}
	let entropy = 0;
	for (const n of counts.values()) {
		const p = n / text.length;
		entropy -= p * Math.log2(p);
	}
	return entropy;
}

function printableRatio(text: string): number {
	if (text.length === 0) {
		return 0;
	}
	let printable = 0;
	for (const ch of text) {
		const code = ch.charCodeAt(0);
		if ((code >= 0x20 && code < 0x7f) || code === 0x0a || code === 0x09) {
			printable++;
		}
	}
	return printable / text.length;
}

// 디코딩한 결과가 대부분 읽을 수 있는 글자일 때만 후보로 삼는다 — 무작위 바이트는 비밀이 아니라 잡음이다.
function acceptDecoded(decoded: string): string | null {
	return printableRatio(decoded) >= 0.9 ? decoded : null;
}

function decodeVariants(text: string): string[] {
	const out: string[] = [];
	try {
		const pct = decodeURIComponent(text);
		if (pct !== text) {
			out.push(pct);
		}
	} catch {
		// 잘못된 퍼센트 인코딩은 후보에서 뺀다.
	}
	// 전체 디코딩이 떠돌이 % 하나로 실패해도 유효한 시퀀스만 부분 디코딩한 변형은 남긴다.
	const partial = text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (m) => {
		try {
			return decodeURIComponent(m);
		} catch {
			return m;
		}
	});
	if (partial !== text && !out.includes(partial)) {
		out.push(partial);
	}
	const unescaped = text.replace(/\\u([0-9a-fA-F]{4})/g, (_m, hex: string) =>
		String.fromCharCode(Number.parseInt(hex, 16)),
	);
	if (unescaped !== text) {
		out.push(unescaped);
	}
	for (const match of text.matchAll(/[A-Za-z0-9+/_-]{16,}={0,2}/g)) {
		const decoded = acceptDecoded(
			Buffer.from(match[0], "base64").toString("latin1"),
		);
		if (decoded !== null) {
			out.push(decoded);
		}
	}
	for (const match of text.matchAll(/\b[0-9a-fA-F]{32,}\b/g)) {
		if (match[0].length % 2 === 0) {
			const decoded = acceptDecoded(
				Buffer.from(match[0], "hex").toString("latin1"),
			);
			if (decoded !== null) {
				out.push(decoded);
			}
		}
	}
	return out;
}

function expand(text: string): string[] {
	const seen = new Set<string>([text]);
	let frontier = [text];
	for (let depth = 0; depth < DECODE_DEPTH; depth++) {
		const next: string[] = [];
		for (const item of frontier) {
			for (const variant of decodeVariants(item)) {
				if (!seen.has(variant) && seen.size < MAX_VARIANTS) {
					seen.add(variant);
					next.push(variant);
				}
			}
		}
		frontier = next;
	}
	return [...seen];
}

function hasKeywordValue(text: string): boolean {
	for (const match of text.matchAll(KEYWORD_VALUE)) {
		const value = match[1] ?? "";
		if (value.length > 0 && !isPlaceholder(value)) {
			return true;
		}
	}
	return false;
}

function hasHighEntropyRun(text: string): boolean {
	for (const match of text.matchAll(RUN)) {
		const run = match[0];
		// 무작위 토큰은 거의 항상 글자와 숫자를 함께 품는다 — 상수 이름·단어 이음은 거르고 거짓 양성을 줄인다.
		if (
			/\d/.test(run) &&
			/[A-Za-z]/.test(run) &&
			shannonEntropy(run) > ENTROPY_THRESHOLD
		) {
			return true;
		}
	}
	return false;
}

function hasCredentialOrPrefix(text: string): boolean {
	return (
		CREDENTIAL_URL.test(text) || KNOWN_PREFIX.test(text) || BEARER.test(text)
	);
}

/** 남은 비밀 의심의 규칙 이름만 돌려준다(없으면 빈 배열). 값은 돌려주지 않는다. */
export function scanResidual(text: string): string[] {
	const hits = new Set<string>();
	for (const variant of expand(text)) {
		if (hasKeywordValue(variant)) {
			hits.add("secret-keyword-value");
		}
		if (hasHighEntropyRun(variant)) {
			hits.add("high-entropy-run");
		}
		if (hasCredentialOrPrefix(variant)) {
			hits.add("credential-url-or-prefix");
		}
	}
	return [...hits].sort();
}
