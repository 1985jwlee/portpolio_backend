import { DISPLAY_NAME_RULES } from "@pf/protocol/constants";

/** 서버의 `details.rule` 을 `nameRules` 문구 키로. 모르는 값은 `unknown`. */
export function nameRuleKey(
	rule: string | undefined,
): (typeof DISPLAY_NAME_RULES)[number] | "unknown" {
	return DISPLAY_NAME_RULES.find((known) => known === rule) ?? "unknown";
}

/** 서버가 만든 손님 이름(`손님-` + 16진 4자)이면 그 4자. 접두는 identity 의 `AnonymousNamePolicy` 가 정한다. */
export function guestSuffix(name: string): string | undefined {
	return /^손님-([0-9a-f]{4})$/.exec(name)?.[1];
}
