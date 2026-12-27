import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PrivacyEn } from "../src/content/privacy/en.tsx";
import { PrivacyKo } from "../src/content/privacy/ko.tsx";

const ko = renderToStaticMarkup(<PrivacyKo />);
const en = renderToStaticMarkup(<PrivacyEn />);
const sections = (html: string) => html.match(/<h2>/g)?.length;
const cookies = (html: string) =>
	[...html.matchAll(/<tr><td>([^<]+)<\/td>/g)].map((found) => found[1]);

const lifetimes = (html: string) =>
	[
		...html.matchAll(/<tr><td>([^<]+)<\/td><td>[^<]*<\/td><td>([^<]+)<\/td>/g),
	].map((found) => [found[1], found[2]]);

describe("개인정보 안내", () => {
	test("두 로케일의 절 수와 쿠키 이름이 같다", () => {
		expect(sections(en)).toBe(sections(ko));
		expect(cookies(en)).toEqual(cookies(ko));
		expect(cookies(ko)).toEqual([
			"__Host-sid",
			"__Secure-oauth",
			"NEXT_LOCALE",
			"theme",
			"cookie_notice",
		]);
	});

	test("쿠키마다 기간이 정해진 값이다", () => {
		expect(lifetimes(ko)).toEqual([
			["__Host-sid", "7일"],
			["__Secure-oauth", "10분"],
			["NEXT_LOCALE", "1년"],
			["theme", "1년"],
			["cookie_notice", "1년"],
		]);
		expect(lifetimes(en)).toEqual([
			["__Host-sid", "7 days"],
			["__Secure-oauth", "10 minutes"],
			["NEXT_LOCALE", "1 year"],
			["theme", "1 year"],
			["cookie_notice", "1 year"],
		]);
	});

	test("초안 표기가 있고 지키지 못할 단정이 없다", () => {
		expect(ko).toContain("법무 검토 전 초안");
		expect(en).toContain("Draft, not yet reviewed");
		expect(ko).not.toMatch(/7일 후 삭제|30일|직접 수정·삭제/);
		expect(en).not.toMatch(/deleted after|30 days|edit or delete your own/);
	});
});
