import { describe, expect, test } from "bun:test";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { EntryCard } from "../src/components/guestbook/entry-card.tsx";
import type { Entry } from "../src/lib/guestbook.ts";
import ko from "../src/messages/ko.json";

const AT = "2026-12-27T00:00:00.000Z";

const render = (now: number) =>
	renderToStaticMarkup(
		<NextIntlClientProvider locale="ko" messages={ko} timeZone="Asia/Seoul">
			<EntryCard
				now={now}
				entry={
					{
						id: "1",
						displayName: "이름\u202E",
						body: "<script>x</script>",
						authorKind: "user",
						isMine: false,
						createdAt: AT,
					} as unknown as Entry
				}
			/>
		</NextIntlClientProvider>,
	);

describe("EntryCard", () => {
	test("이름은 bdi 안에, 작성자 종류는 글자로, 본문은 글자 그대로", () => {
		const html = render(Date.parse(AT) + 3_600_000);
		expect(html).toContain("<bdi>이름\u202E</bdi>");
		expect(html).toContain(ko.guestbook.user);
		expect(html).toContain("&lt;script&gt;");
		expect(html).toContain("1시간 전");
		// 삭제 요청에 적을 정확한 시각은 속성이 아니라 글자로 보인다.
		expect(html).toContain("· 2026-12-27 00:00 UTC</time>");
	});

	test("미래 시각은 방금", () => {
		expect(render(Date.parse(AT) - 600_000)).toContain(ko.guestbook.justNow);
	});
});
