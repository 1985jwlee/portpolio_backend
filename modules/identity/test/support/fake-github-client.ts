// 시험용 GitHub 클라이언트 — 정한 결과를 돌려주거나 정한 오류를 던진다. 호출 횟수와 호출 시점의 부가 정보를 기록한다.
import type {
	AccessToken,
	GithubClient,
	GithubProfile,
} from "../../src/port/github-client";

export type FakeGithubOptions = {
	readonly exchangeError?: Error;
	readonly profileError?: Error;
	readonly profile?: GithubProfile;
	/** 호출될 때마다 불리는 관찰 훅 — "외부 호출 중 열린 tx 가 없다" 같은 단언에 쓴다. */
	readonly onCall?: (what: "exchange" | "fetchProfile") => void;
};

export const DEFAULT_PROFILE: GithubProfile = {
	id: 583231n,
	login: "octocat",
	avatarUrl: "https://example.test/a.png",
};

export class FakeGithubClient implements GithubClient {
	readonly #options: FakeGithubOptions;
	exchangeCalls: { code: string; verifier: string }[] = [];
	profileCalls = 0;

	constructor(options: FakeGithubOptions = {}) {
		this.#options = options;
	}

	async exchange(code: string, verifier: string): Promise<AccessToken> {
		this.#options.onCall?.("exchange");
		this.exchangeCalls.push({ code, verifier });
		if (this.#options.exchangeError !== undefined) {
			throw this.#options.exchangeError;
		}
		return { value: "gho_TOKEN-SENTINEL" };
	}

	async fetchProfile(_token: AccessToken): Promise<GithubProfile> {
		this.#options.onCall?.("fetchProfile");
		this.profileCalls += 1;
		if (this.#options.profileError !== undefined) {
			throw this.#options.profileError;
		}
		return this.#options.profile ?? DEFAULT_PROFILE;
	}
}
