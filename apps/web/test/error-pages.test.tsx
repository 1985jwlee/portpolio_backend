import { describe, expect, test } from "bun:test";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { generateMetadata as restMetadata } from "../src/app/[locale]/[...rest]/page.tsx";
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

describe("없는 주소의 제목", () => {
	// 이 export 가 없으면 스크립트가 돈 뒤 404 제목이 사이트 이름으로 바뀐다(#56).
	test("[...rest] 의 generateMetadata 도 404 를 던진다", () => {
		let thrown: unknown;
		try {
			restMetadata();
		} catch (error) {
			thrown = error;
		}
		expect(thrown).toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
	});
});
