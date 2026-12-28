import { describe, expect, test } from "bun:test";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { ComposeForm } from "../src/components/guestbook/compose-form.tsx";
import type { usePostEntry } from "../src/hooks/use-post-entry.ts";
import type { MeState } from "../src/lib/me.ts";
import ko from "../src/messages/ko.json";

const me: MeState = {
	status: "ready",
	me: {
		kind: "anonymous",
		displayName: "손님-3fa9",
		isAdmin: false,
		writeLocked: false,
	},
};

describe("ComposeForm", () => {
	// `disabled` 는 초점을 가진 버튼에서 초점을 거둔다(#55).
	test("보내는 동안 제출 버튼은 disabled 가 아니라 aria-disabled 다", () => {
		const post: ReturnType<typeof usePostEntry> = {
			state: { status: "sending", input: { body: "x" } },
			sent: [],
			submit: async () => "unknown",
			restart: () => {},
			edited: () => {},
		};
		const html = renderToStaticMarkup(
			<NextIntlClientProvider locale="ko" messages={ko} timeZone="Asia/Seoul">
				<ComposeForm me={me} post={post} />
			</NextIntlClientProvider>,
		);
		const button = /<button[^>]*type="submit"[^>]*>/.exec(html)?.[0] ?? "";
		expect(button).toContain('aria-disabled="true"');
		expect(button).not.toMatch(/\sdisabled(=|\s|>)/);
	});
});
