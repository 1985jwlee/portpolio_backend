import { DISPLAY_NAME_RULES } from "@pf/protocol/constants";

/** 서버의 `details.rule` 을 `nameRules` 문구 키로. 모르는 값은 `unknown`. */
export function nameRuleKey(
	rule: string | undefined,
): (typeof DISPLAY_NAME_RULES)[number] | "unknown" {
	return DISPLAY_NAME_RULES.find((known) => known === rule) ?? "unknown";
}
