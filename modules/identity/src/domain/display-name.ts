import { Result, ValueObject } from "@pf/kernel";
import { type DisplayNameRule, InvalidDisplayNameError } from "./errors.ts";

const MIN_CODE_POINTS = 2;
const MAX_CODE_POINTS = 20;

// `v` 플래그가 있어야 `RGI_Emoji`(여러 코드포인트로 된 표준 이모지)를 한 덩어리로 잡는다.
const STANDARD_EMOJI = /\p{RGI_Emoji}/gv;
// 아랍·인도계 글자 사이의 ZWNJ·ZWJ 는 철자다. 모음 부호·비라마 뒤에도 오므로 Script_Extensions 로 본다.
const JOINING_LETTER =
	"[\\p{scx=Arab}\\p{scx=Deva}\\p{scx=Beng}\\p{scx=Guru}\\p{scx=Gujr}\\p{scx=Orya}\\p{scx=Taml}\\p{scx=Telu}\\p{scx=Knda}\\p{scx=Mlym}\\p{scx=Sinh}]";
const SCRIPT_JOINER = new RegExp(
	`(?<=${JOINING_LETTER})[\\u200C\\u200D](?=${JOINING_LETTER})`,
	"gu",
);
// 한자 뒤의 이체자 선택자.
const HAN_VARIATION = /(?<=\p{Script=Han})[\u{E0100}-\u{E01EF}]/gu;
// 서식 문자·무시 가능 문자·줄/문단 구분자·짝 없는 서로게이트·점자 공백.
const INVISIBLE =
	/[\p{Cf}\p{Default_Ignorable_Code_Point}\p{Cs}\u2028\u2029\u2800]/u;

function reject(rule: DisplayNameRule): Result<never, InvalidDisplayNameError> {
	return Result.err(new InvalidDisplayNameError(rule));
}

function hasInvisible(name: string): boolean {
	// 이모지는 지우지 않고 글자 하나로 바꾼다 — 지우면 떨어져 있던 글자가 붙어 앞뒤 조건이 잘못 맞는다.
	const rest = name
		.replace(STANDARD_EMOJI, "x")
		.replace(SCRIPT_JOINER, "")
		.replace(HAN_VARIATION, "");
	return INVISIBLE.test(rest);
}

/**
 * 사용자에게 보이는 이름. NFC 로 정규화한 뒤 판정하고 정규화한 값을 보관한다.
 * 규칙: 코드포인트 2~20자 · 제어문자 없음 · 방향 제어·보이지 않는 문자 없음 · 앞뒤 공백 없음 · 연속 공백 없음.
 * 자동 trim 은 하지 않는다.
 */
export class DisplayName extends ValueObject<string> {
	protected constructor(value: string) {
		super(value);
	}

	/** 새로 들어오는 이름을 검사한다. */
	static create(raw: unknown): Result<DisplayName, InvalidDisplayNameError> {
		return DisplayName.check(raw, true);
	}

	/** 저장된 이름을 되살린다 — 보이지 않는 문자 규칙이 생기기 전에 저장한 이름도 계속 읽혀야 한다. */
	static fromStored(
		raw: unknown,
	): Result<DisplayName, InvalidDisplayNameError> {
		return DisplayName.check(raw, false);
	}

	private static check(
		raw: unknown,
		rejectInvisible: boolean,
	): Result<DisplayName, InvalidDisplayNameError> {
		if (typeof raw !== "string") {
			return reject("type");
		}
		const name = raw.normalize("NFC");
		if (/\p{Cc}/u.test(name)) {
			return reject("control");
		}
		if (rejectInvisible && hasInvisible(name)) {
			return reject("invisible");
		}
		if (/^\s|\s$/u.test(name)) {
			return reject("edge_space");
		}
		if (/\s{2}/u.test(name)) {
			return reject("repeated_space");
		}
		// UTF-16 길이가 아니라 코드포인트로 센다 — 서로게이트 쌍(이모지)을 한 글자로 본다.
		const length = [...name].length;
		if (length < MIN_CODE_POINTS || length > MAX_CODE_POINTS) {
			return reject("length");
		}
		return Result.ok(new DisplayName(name));
	}
}
