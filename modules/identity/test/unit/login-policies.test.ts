// 로그인 보조 정책 시험(L2) — 돌아갈 경로 정화·PKCE·기본 표시 이름·GitHub 오류 코드 허용 목록.
import { describe, expect, test } from "bun:test";
import { githubProviderErrorOf } from "../../src/domain/errors";
import { DisplayNamePolicy } from "../../src/service/display-name-policy";
import { PkceService } from "../../src/service/pkce-service";
import { ReturnToSanitizer } from "../../src/service/return-to-sanitizer";

describe("ReturnToSanitizer", () => {
	const sanitizer = new ReturnToSanitizer();

	test.each([
		["//evil.com"],
		["/\\evil.com"],
		["https://evil.com"],
		["javascript:alert(1)"],
		["/\t/evil.com"],
		["/a\nb"],
		[`/${"a".repeat(2048)}`],
		[""],
		[undefined],
		["guestbook"],
		["/.//evil.com"],
		["/%2e//evil.com"],
		["/%2E//evil.com"],
		["/..//evil.com"],
		// AI 수정(15-5): 값 기준 역슬래시 1개(`/.\evil.com`)는 같은 출처로 풀려 위험하지 않다. 다른 출처로 새는 역슬래시 2개 값을 더하고 기존 줄은 남겼다.
		["/.\\evil.com"],
		["/.\\\\evil.com"],
		["/a/../..//evil.com"],
		// AI 수정(15-6): 이 주석(H)이 ASCII 표본 위에 있어 대상인 가×700 줄 위로 옮겼다. 문구는 그대로다.
		// 직접 작성(H): 비ASCII 는 고정점 검사가 먼저 거른다 — 이 표본은 바이트 상한의 가드가 아니다
		[`/${"가".repeat(700)}`],
		// 직접 작성 끝
		["/a b"],
	])("안전하지 않은 값 %p 는 / 로 바뀐다", (raw) => {
		expect(sanitizer.sanitize(raw)).toBe("/");
	});

	test("쿼리·해시가 있는 같은 출처 경로는 그대로 통과한다", () => {
		expect(sanitizer.sanitize("/guestbook?x=1#a")).toBe("/guestbook?x=1#a");
		expect(sanitizer.sanitize("/")).toBe("/");
	});

	test("정규화로 바뀌지 않는 값은 원문 그대로 통과하고 다시 풀어도 같다", () => {
		const samples = [
			"/",
			"/guestbook?x=1#a",
			"/a?x=1#h",
			"/blog",
			"/%EA%B0%80",
			"/%2f%2fevil.com",
		];
		for (const raw of samples) {
			expect(sanitizer.sanitize(raw)).toBe(raw);
			const url = new URL(raw, "http://placeholder.invalid");
			expect(`${url.pathname}${url.search}${url.hash}`).toBe(raw);
		}
	});

	test("정확히 2048자는 통과한다", () => {
		const path = `/${"a".repeat(2047)}`;
		expect(sanitizer.sanitize(path)).toBe(path);
	});
});

describe("PkceService", () => {
	test("RFC 7636 부록 B 의 verifier 는 문서의 challenge 를 낸다", async () => {
		const challenge = await new PkceService().challengeOf(
			"dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
		);
		expect(challenge).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
	});
});

describe("DisplayNamePolicy", () => {
	const policy = new DisplayNamePolicy();
	const SEED = "01900000-0000-7000-8000-00000000abcd";

	test("정상 로그인 이름은 그대로 쓴다", () => {
		expect(policy.fromGithubLogin("octocat", SEED).value).toBe("octocat");
	});

	test("20 코드포인트를 넘으면 앞 20 코드포인트만 쓴다", () => {
		const login = "a".repeat(39);
		expect(policy.fromGithubLogin(login, SEED).value).toBe("a".repeat(20));
	});

	test("이모지도 한 글자로 센다", () => {
		const login = "😀".repeat(25);
		expect([...policy.fromGithubLogin(login, SEED).value]).toHaveLength(20);
	});

	test("1자 이름은 user-<seed 끝 4자> 로 대신한다", () => {
		expect(policy.fromGithubLogin("a", SEED).value).toBe("user-abcd");
	});

	test("제어문자가 있으면 대체 이름을 쓴다", () => {
		expect(policy.fromGithubLogin("ab\ncd", SEED).value).toBe("user-abcd");
	});
});

describe("githubProviderErrorOf", () => {
	test("허용 목록의 값은 그대로 돌려준다", () => {
		for (const code of [
			"access_denied",
			"redirect_uri_mismatch",
			"application_suspended",
			"incorrect_client_credentials",
			"bad_verification_code",
			"unverified_user_email",
		]) {
			expect(githubProviderErrorOf(code)).toBe(code as never);
		}
	});

	test.each([
		["ACCESS_DENIED"],
		[" access_denied"],
		["access_denied "],
		["<script>"],
		["a".repeat(201)],
		[42],
		[undefined],
		[null],
		[""],
	])("목록 밖 값 %p 는 other 다", (raw) => {
		expect(githubProviderErrorOf(raw)).toBe("other");
	});
});
