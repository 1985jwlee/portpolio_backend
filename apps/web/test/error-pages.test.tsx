import { describe, expect, test } from "bun:test";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import ErrorPage from "../src/app/[locale]/error.tsx";
import GlobalError from "../src/app/global-error.tsx";
import en from "../src/messages/en.json";
import ko from "../src/messages/ko.json";

describe("오류 화면", () => {
	test.each([
		["ko", ko],
		["en", en],
	] as const)(
		"%s: 번역된 문구를 내고 예외 내용을 내지 않는다",
		(locale, messages) => {
			const props = {
				retry: () => {},
				error: new Error("내부 사정 secret"),
			};
			const html = renderToStaticMarkup(
				<NextIntlClientProvider
					locale={locale}
					messages={messages}
					timeZone="Asia/Seoul"
				>
					<ErrorPage {...props} />
				</NextIntlClientProvider>,
			);
			expect(html).toContain(messages.errorPage.title);
			expect(html).toContain(messages.errorPage.retry);
			expect(html).not.toContain("secret");
		},
	);

	test("global-error 는 제공자 없이 두 언어 문구를 낸다", () => {
		const html = renderToStaticMarkup(<GlobalError />);
		expect(html).toContain("문제가 생겼습니다");
		expect(html).toContain("Something went wrong");
	});
});
