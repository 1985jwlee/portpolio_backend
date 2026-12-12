// GitHub 클라이언트 시험(L2) — 대역 fetch 로 응답 분류와 요청 모양을 본다. 비밀이 오류에 실리지 않는 것도 확인한다.
import { describe, expect, test } from "bun:test";
import { HttpGithubClient } from "../../src/adapter/github/github-client";
import {
	GithubRejectedError,
	GithubUnavailableError,
} from "../../src/domain/errors";

const SECRET = "client-secret-SENTINEL";
const TOKEN = "gho_access-token-SENTINEL";
const REFRESH = "ghr_refresh-token-SENTINEL";

type Call = { url: string; init: RequestInit };

function clientWith(respond: () => Response | Promise<Response>) {
	const calls: Call[] = [];
	const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
		calls.push({ url: String(url), init: init ?? {} });
		return respond();
	}) as typeof fetch;
	const client = new HttpGithubClient(
		{ clientId: "cid", clientSecret: SECRET, redirectUri: "https://x/cb" },
		fetchFn,
	);
	return { client, calls };
}

// 중단되지 않는 신호 — 호출자(usecase)가 마감을 정하므로 어댑터 시험은 신호만 넘긴다.
const live = (): AbortSignal => new AbortController().signal;

const json = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});

const headerOf = (call: Call | undefined, name: string): string | undefined =>
	((call?.init.headers ?? {}) as Record<string, string>)[name];

async function rejection(promise: Promise<unknown>): Promise<unknown> {
	return promise.then(
		() => null,
		(error: unknown) => error,
	);
}

describe("HttpGithubClient.exchange", () => {
	test("성공하면 토큰을 돌려주고 요청에 code_verifier·Accept 가 실린다", async () => {
		const { client, calls } = clientWith(() => json({ access_token: TOKEN }));
		expect(await client.exchange("the-code", "the-verifier", live())).toEqual({
			value: TOKEN,
		});
		const call = calls[0];
		expect(call?.url).toBe("https://github.com/login/oauth/access_token");
		expect(headerOf(call, "Accept")).toBe("application/json");
		const form = new URLSearchParams(String(call?.init.body));
		expect(form.get("code")).toBe("the-code");
		expect(form.get("code_verifier")).toBe("the-verifier");
		expect(form.get("client_secret")).toBe(SECRET);
	});

	test("만료형 응답의 refresh_token 은 읽지 않고 결과에도 없다", async () => {
		const { client } = clientWith(() =>
			json({
				access_token: TOKEN,
				refresh_token: REFRESH,
				expires_in: 28800,
				refresh_token_expires_in: 15811200,
			}),
		);
		const token = await client.exchange("c", "v", live());
		expect(JSON.stringify(token)).not.toContain(REFRESH);
	});

	test("200 + error 는 GithubRejectedError 이고 providerError 는 허용 목록 값이다", async () => {
		const { client } = clientWith(() =>
			json({
				error: "incorrect_client_credentials",
				error_description: `secret ${SECRET}`,
			}),
		);
		const error = await rejection(client.exchange("c", "v", live()));
		expect(error).toBeInstanceOf(GithubRejectedError);
		expect((error as GithubRejectedError).details).toEqual({
			providerError: "incorrect_client_credentials",
		});
		expect(JSON.stringify(error)).not.toContain(SECRET);
		expect((error as Error).message).not.toContain(SECRET);
	});

	test("목록 밖 error 코드는 other 다", async () => {
		const { client } = clientWith(() => json({ error: "<script>x" }));
		const error = await rejection(client.exchange("c", "v", live()));
		expect((error as GithubRejectedError).details).toEqual({
			providerError: "other",
		});
	});

	test("4xx 비 JSON 본문은 GithubRejectedError(other)", async () => {
		const { client } = clientWith(
			() => new Response("<html>nope</html>", { status: 401 }),
		);
		const error = await rejection(client.exchange("c", "v", live()));
		expect(error).toBeInstanceOf(GithubRejectedError);
		expect((error as GithubRejectedError).details).toEqual({
			providerError: "other",
		});
	});

	test("5xx 는 GithubUnavailableError", async () => {
		const { client } = clientWith(() => json({}, 503));
		expect(await rejection(client.exchange("c", "v", live()))).toBeInstanceOf(
			GithubUnavailableError,
		);
	});

	test("200 인데 JSON 이 아니면 GithubUnavailableError", async () => {
		const { client } = clientWith(() => new Response("oops", { status: 200 }));
		expect(await rejection(client.exchange("c", "v", live()))).toBeInstanceOf(
			GithubUnavailableError,
		);
	});

	test("네트워크 오류·시간 초과는 GithubUnavailableError 이고 원인을 싣지 않는다", async () => {
		const { client } = clientWith(() => {
			throw new Error(`connect ECONNREFUSED ${SECRET}`);
		});
		const error = await rejection(client.exchange("c", "v", live()));
		expect(error).toBeInstanceOf(GithubUnavailableError);
		expect(JSON.stringify(error)).not.toContain(SECRET);
		expect((error as Error).cause).toBeUndefined();
	});
});

describe("HttpGithubClient 마감 신호", () => {
	test("호출자의 신호를 fetch 의 init.signal 로 그대로 넘긴다", async () => {
		const { client, calls } = clientWith(() => json({ access_token: TOKEN }));
		const signal = live();
		await client.exchange("c", "v", signal);
		expect(calls[0]?.init.signal).toBe(signal);
	});

	test("이미 중단된 신호는 GithubUnavailableError 이고 원인을 싣지 않는다", async () => {
		const fetchFn = (async (
			_url: string | URL | Request,
			init?: RequestInit,
		) => {
			if (init?.signal?.aborted) {
				throw new DOMException("aborted", "AbortError");
			}
			return json({ access_token: TOKEN });
		}) as typeof fetch;
		const client = new HttpGithubClient(
			{ clientId: "cid", clientSecret: SECRET, redirectUri: "https://x/cb" },
			fetchFn,
		);
		const controller = new AbortController();
		controller.abort();
		const error = await rejection(client.exchange("c", "v", controller.signal));
		expect(error).toBeInstanceOf(GithubUnavailableError);
		expect((error as Error).cause).toBeUndefined();
	});
});

describe("HttpGithubClient.fetchProfile", () => {
	const profile = {
		id: 583231,
		login: "octocat",
		avatar_url: "https://a/b.png",
	};

	test("성공하면 id 를 bigint 로 돌려주고 Authorization·User-Agent 가 실린다", async () => {
		const { client, calls } = clientWith(() => json(profile));
		expect(await client.fetchProfile({ value: TOKEN }, live())).toEqual({
			id: 583231n,
			login: "octocat",
			avatarUrl: "https://a/b.png",
		});
		const headers = (calls[0]?.init.headers ?? {}) as Record<string, string>;
		expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
		expect(headers["User-Agent"]).toBeTruthy();
	});

	test.each([
		["401", () => json({ message: "Bad credentials" }, 401)],
		["500", () => json({}, 500)],
		["id 가 문자열", () => json({ ...profile, id: "1" })],
		["id 가 0", () => json({ ...profile, id: 0 })],
		["id 가 소수", () => json({ ...profile, id: 1.5 })],
		["login 이 빈 문자열", () => json({ ...profile, login: "" })],
		["avatar_url 없음", () => json({ id: 1, login: "a" })],
		["본문이 JSON 이 아님", () => new Response("x", { status: 200 })],
	])("%s 는 GithubUnavailableError", async (_name, respond) => {
		const { client } = clientWith(respond);
		const error = await rejection(
			client.fetchProfile({ value: TOKEN }, live()),
		);
		expect(error).toBeInstanceOf(GithubUnavailableError);
		expect(JSON.stringify(error)).not.toContain(TOKEN);
	});
});
