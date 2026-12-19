import { describe, expect, test } from "bun:test";
import { maskText } from "./mask.ts";

// 표본은 전부 명백한 가짜다. 비밀 모양 문자열은 소스에 통으로 두지 않고 조각을 이어 만든다(KB #55·#128).
const scheme = "postgres" + "://";
const fakeToken = "ghp" + "_" + "0".repeat(36);

describe("maskText", () => {
	test("DB URL 은 자격 증명 유무와 관계없이 가린다", () => {
		expect(maskText(`연결 ${scheme}app:pw0000@db:5432/x 실패`)).toBe(
			"연결 <db-url> 실패",
		);
		expect(maskText(`연결 ${scheme}db:5432/x 실패`)).toBe("연결 <db-url> 실패");
	});
	test("Bearer·GitHub 토큰 접두를 가린다", () => {
		expect(maskText("h: Bearer abc.def-ghi")).toBe("h: <token>");
		expect(maskText(`token ${fakeToken} end`)).toBe("token <token> end");
	});
	test("쿠키 이름=값과 Cookie 헤더를 가린다", () => {
		expect(maskText("__Host-sid=abcdef; x=1")).toContain("__Host-sid=<cookie>");
		expect(maskText("pf_oauth=zzz")).toBe("pf_oauth=<cookie>");
		expect(maskText("Cookie: a=b; c=d")).toBe("Cookie: <cookie>");
	});
	test("code·state 쿼리 값을 가리고 퍼센트 인코딩된 것도 가린다", () => {
		expect(maskText("/cb?code=abc123&state=xyz")).toBe(
			"/cb?code=<token>&state=<token>",
		);
		expect(maskText("/cb?code%3Dabc123")).toBe("/cb?code=<token>");
	});
	test("숫자를 품은 32자 이상 토큰을 가리되 숫자 없는 긴 이름은 둔다", () => {
		expect(maskText(`id ${"a1".repeat(20)}`)).toBe("id <token>");
		expect(maskText("ADMIN_GITHUB_IDS_MISSING_CONFIG_VALUE_X")).toBe(
			"ADMIN_GITHUB_IDS_MISSING_CONFIG_VALUE_X",
		);
	});
	test("이메일·IPv4·IPv6·4자리 이상 숫자열을 가린다", () => {
		expect(maskText("a@example.test")).toBe("<email>");
		expect(maskText("from 203.0.113.7 ok")).toBe("from <ip> ok");
		expect(maskText("from 2001:db8::1 ok")).toBe("from <ip> ok");
		expect(maskText("user 123456 id")).toBe("user <num> id");
		expect(maskText("count 123")).toBe("count 123");
	});
	test("잘못된 퍼센트 인코딩이어도 던지지 않는다", () => {
		expect(maskText("100% sure")).toBe("100% sure");
	});
	// 떠돌이 % 하나가 줄 전체의 디코딩을 끄면 인코딩된 비밀이 마스킹 대신 차단으로 떨어진다(BUGFINDER-1·GOAL-1).
	test("떠돌이 % 가 있어도 유효한 %XX 묶음은 풀어 마스킹한다", () => {
		expect(
			maskText("100% ok postgres%3A%2F%2Fapp%3Asecret%40host:5432/db"),
		).toBe("100% ok <db-url>");
		expect(maskText("50% x code%3Dabc123")).toBe("50% x code=<token>");
		expect(maskText("100% sure /cb?code%3Dabc123")).toBe(
			"100% sure /cb?code=<token>",
		);
	});
});
