import { useTranslations } from "next-intl";
import { guestSuffix } from "../lib/name-rule.ts";

/** 사용자가 정한 이름을 그리는 유일한 자리 — 글자 방향이 옆의 글자에 번지지 않게 격리한다. */
export function UserName({
	name,
	guest = false,
}: {
	name: string;
	guest?: boolean;
}) {
	const t = useTranslations("auth");
	// 그리는 글자만 바꾼다 — 저장값과 신분 비교는 원래 이름을 쓴다.
	const suffix = guest ? guestSuffix(name) : undefined;
	return (
		<span className="user-name">
			<bdi>{suffix === undefined ? name : t("guestName", { suffix })}</bdi>
		</span>
	);
}
