// GitHub OAuth HTTP 클라이언트 — 코드 교환과 프로필 조회. 토큰·응답 본문·error_description 은 오류에 싣지 않는다.
import {
	GithubRejectedError,
	GithubUnavailableError,
	githubProviderErrorOf,
} from "../../domain/errors.ts";
import type {
	AccessToken,
	GithubClient,
	GithubProfile,
} from "../../port/github-client.ts";

export type GithubClientConfig = {
	readonly clientId: string;
	readonly clientSecret: string;
	readonly redirectUri: string;
};

const TOKEN_URL = "https://github.com/login/oauth/access_token";
const USER_URL = "https://api.github.com/user";

/** 응답 본문을 JSON 객체로 읽는다. 아니면 null. */
async function readJsonObject(
	response: Response,
): Promise<Record<string, unknown> | null> {
	try {
		const body: unknown = await response.json();
		return typeof body === "object" && body !== null
			? (body as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

export class HttpGithubClient implements GithubClient {
	readonly #config: GithubClientConfig;
	readonly #fetch: typeof fetch;

	constructor(config: GithubClientConfig, fetchFn: typeof fetch = fetch) {
		this.#config = config;
		this.#fetch = fetchFn;
	}

	async exchange(
		code: string,
		verifier: string,
		signal: AbortSignal,
	): Promise<AccessToken> {
		const form = new URLSearchParams({
			client_id: this.#config.clientId,
			client_secret: this.#config.clientSecret,
			code,
			redirect_uri: this.#config.redirectUri,
			code_verifier: verifier,
		});
		const response = await this.#send(
			TOKEN_URL,
			{
				method: "POST",
				headers: {
					Accept: "application/json",
					"Content-Type": "application/x-www-form-urlencoded",
				},
				body: form,
			},
			signal,
		);
		if (response.status >= 500) {
			throw new GithubUnavailableError();
		}
		const body = await readJsonObject(response);
		// 만료형 응답의 refresh_token·expires_in 은 읽지 않고 버린다 — 분류는 access_token 유무로만 한다.
		const token = body?.access_token;
		if (response.ok && typeof token === "string" && token !== "") {
			return { value: token };
		}
		if (response.ok && body === null) {
			throw new GithubUnavailableError();
		}
		throw new GithubRejectedError({
			details: { providerError: githubProviderErrorOf(body?.error) },
		});
	}

	async fetchProfile(
		token: AccessToken,
		signal: AbortSignal,
	): Promise<GithubProfile> {
		const response = await this.#send(
			USER_URL,
			{
				method: "GET",
				headers: {
					Authorization: `Bearer ${token.value}`,
					Accept: "application/vnd.github+json",
					"User-Agent": "portpolio-backend",
				},
			},
			signal,
		);
		const body = response.ok ? await readJsonObject(response) : null;
		const id = body?.id;
		const login = body?.login;
		const avatarUrl = body?.avatar_url;
		if (
			typeof id !== "number" ||
			!Number.isSafeInteger(id) ||
			id <= 0 ||
			typeof login !== "string" ||
			login === "" ||
			typeof avatarUrl !== "string"
		) {
			throw new GithubUnavailableError();
		}
		return { id: BigInt(id), login, avatarUrl };
	}

	/** 네트워크 오류·호출자 마감 중단을 `GithubUnavailableError` 로 바꾼다. 원인(URL·헤더가 실릴 수 있다)은 싣지 않는다. */
	async #send(
		url: string,
		init: RequestInit,
		signal: AbortSignal,
	): Promise<Response> {
		try {
			return await this.#fetch(url, { ...init, signal });
		} catch {
			throw new GithubUnavailableError();
		}
	}
}
