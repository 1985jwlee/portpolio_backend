// GitHub 로그인 시작 시험(L2) — 실제 NodeTokenGenerator·코덱·PKCE 로 verifier 규격과 challenge 일치를 본다.
import { describe, expect, test } from "bun:test";
import { FakeClock } from "@pf/testkit";
import { NodeTokenGenerator } from "../../src/adapter/crypto/node-token-generator";
import { HmacOAuthStateCodec } from "../../src/adapter/crypto/oauth-state-codec";
import { PkceService } from "../../src/service/pkce-service";
import { ReturnToSanitizer } from "../../src/service/return-to-sanitizer";
import { BeginGithubLogin } from "../../src/usecase/command/begin-github-login";
import { T0 } from "../support/builders";

const codec = new HmacOAuthStateCodec(new Uint8Array(32).fill(3));
const pkce = new PkceService();

function make() {
	return new BeginGithubLogin({
		codec,
		pkce,
		sanitizer: new ReturnToSanitizer(),
		tokens: new NodeTokenGenerator(),
		clock: new FakeClock(T0),
		github: { clientId: "cid", redirectUri: "https://api.example/cb" },
		oauthCookieName: "pf_oauth",
	});
}

describe("BeginGithubLogin", () => {
	test("봉인값의 verifier 는 RFC 7636 규격이고 Location 의 challenge 가 그 S256 값이다", async () => {
		const result = await make().execute(undefined, {
			returnTo: "/guestbook",
		});
		if (!result.ok) throw result.error;
		const { location, cookie } = result.value;

		const url = new URL(location);
		expect(url.origin + url.pathname).toBe(
			"https://github.com/login/oauth/authorize",
		);
		expect(url.searchParams.get("client_id")).toBe("cid");
		expect(url.searchParams.get("redirect_uri")).toBe("https://api.example/cb");
		expect(url.searchParams.get("code_challenge_method")).toBe("S256");
		expect(url.searchParams.has("scope")).toBe(false);

		const state = url.searchParams.get("state");
		const opened = await codec.open(cookie.value, state ?? undefined, T0);
		if (!opened.ok) throw opened.error;
		expect(opened.value.verifier).toMatch(/^[A-Za-z0-9._~-]{43,128}$/);
		expect(opened.value.returnTo).toBe("/guestbook");
		expect(url.searchParams.get("code_challenge")).toBe(
			await pkce.challengeOf(opened.value.verifier),
		);
		expect(cookie.name).toBe("pf_oauth");
		expect(cookie.maxAgeSeconds).toBe(600);
		expect(opened.value.exp).toBe(Math.floor(T0.getTime() / 1000) + 600);
	});

	test("위험한 returnTo 는 / 로 정화해 봉인한다", async () => {
		const result = await make().execute(undefined, {
			returnTo: "//evil.com",
		});
		if (!result.ok) throw result.error;
		const state = new URL(result.value.location).searchParams.get("state");
		const opened = await codec.open(
			result.value.cookie.value,
			state ?? undefined,
			T0,
		);
		expect(opened.ok && opened.value.returnTo).toBe("/");
	});
});
