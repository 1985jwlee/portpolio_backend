// 글 본문 값 객체 — 정규화·문자 규칙·길이·줄 수 상한.
import { Result, ValidationError, ValueObject } from "@pf/kernel";
import { ENTRY_BODY_MAX_CHARS, ENTRY_BODY_MAX_LINES } from "@pf/protocol";

// 짝이 깨진 서로게이트. u 플래그에서는 짝이 맞는 쌍이 한 코드포인트라 걸리지 않는다.
const LONE_SURROGATE = /\p{Surrogate}/u;
// 탭과 줄바꿈(\n)만 뺀 제어 문자.
const CONTROL = /[^\P{Cc}\t\n]/u;
// 글자 순서를 뒤집는 방향 제어 문자(D17).
const BIDI_CONTROL = /[\u202A-\u202E\u2066-\u2069]/u;
// 화면에 보이지 않는 글자 — 판정에만 쓰고 본문에서는 지우지 않는다(이모지를 잇는 U+200D 가 여기 든다).
const INVISIBLE = /[\s\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

export function hasLoneSurrogate(value: string): boolean {
	return LONE_SURROGATE.test(value);
}

function reject(message: string): Result<never, ValidationError> {
	return Result.err(new ValidationError({ message }));
}

export class EntryBody extends ValueObject<string> {
	protected constructor(value: string) {
		super(value);
	}

	static create(raw: string): Result<EntryBody, ValidationError> {
		// jsonb 저장에서 DB 오류(500)가 되기 전에 여기서 400 으로 막는다.
		if (hasLoneSurrogate(raw)) {
			return reject("본문에 짝이 깨진 문자가 있다");
		}
		const body = raw.normalize("NFC").trim();
		if (CONTROL.test(body)) {
			return reject("본문에 제어 문자가 있다");
		}
		if (BIDI_CONTROL.test(body)) {
			return reject("본문에 방향 제어 문자가 있다");
		}
		if (body.replace(INVISIBLE, "") === "") {
			return reject("본문에 보이는 글자가 없다");
		}
		// UTF-16 길이가 아니라 코드포인트로 센다.
		if ([...body].length > ENTRY_BODY_MAX_CHARS) {
			return reject("본문이 너무 길다");
		}
		if (body.split("\n").length > ENTRY_BODY_MAX_LINES) {
			return reject("본문의 줄 수가 너무 많다");
		}
		return Result.ok(new EntryBody(body));
	}
}
