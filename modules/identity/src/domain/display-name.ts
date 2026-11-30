import { Result, ValidationError, ValueObject } from "@pf/kernel";

const MIN_CODE_POINTS = 2;
const MAX_CODE_POINTS = 20;

/** 어느 규칙에 걸렸는지 — 오류 details 에는 이 고정 문자열만 싣는다(입력 원문은 싣지 않는다). */
type DisplayNameRule =
	| "type"
	| "control"
	| "edge-space"
	| "repeated-space"
	| "length";

function reject(rule: DisplayNameRule): Result<never, ValidationError> {
	return Result.err(
		new ValidationError({
			message: "표시 이름이 규칙에 맞지 않는다",
			details: { rule },
		}),
	);
}

/**
 * 사용자에게 보이는 이름. NFC 로 정규화한 뒤 판정하고 정규화한 값을 보관한다.
 * 규칙: 코드포인트 2~20자 · 제어문자 없음 · 앞뒤 공백 없음 · 연속 공백 없음. 자동 trim 은 하지 않는다.
 */
export class DisplayName extends ValueObject<string> {
	protected constructor(value: string) {
		super(value);
	}

	static create(raw: unknown): Result<DisplayName, ValidationError> {
		if (typeof raw !== "string") {
			return reject("type");
		}
		const name = raw.normalize("NFC");
		if (/\p{Cc}/u.test(name)) {
			return reject("control");
		}
		if (/^\s|\s$/u.test(name)) {
			return reject("edge-space");
		}
		if (/\s{2}/u.test(name)) {
			return reject("repeated-space");
		}
		// UTF-16 길이가 아니라 코드포인트로 센다 — 서로게이트 쌍(이모지)을 한 글자로 본다.
		const length = [...name].length;
		if (length < MIN_CODE_POINTS || length > MAX_CODE_POINTS) {
			return reject("length");
		}
		return Result.ok(new DisplayName(name));
	}
}
