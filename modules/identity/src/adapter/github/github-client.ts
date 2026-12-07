// GitHub OAuth HTTP 클라이언트 — 코드 교환과 프로필 조회.
// 스켈레톤(S2-3): 본문은 아직 없다.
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

export class HttpGithubClient implements GithubClient {
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #config: GithubClientConfig;

	constructor(config: GithubClientConfig) {
		this.#config = config;
	}

	async exchange(_code: string, _verifier: string): Promise<AccessToken> {
		throw new Error("not implemented: S2-3 HttpGithubClient.exchange");
	}

	async fetchProfile(_token: AccessToken): Promise<GithubProfile> {
		throw new Error("not implemented: S2-3 HttpGithubClient.fetchProfile");
	}
}
