// GitHub OAuth 클라이언트 포트 — 외부 API 를 부르며 DB 표는 건드리지 않는다.
export type AccessToken = { readonly value: string };

export type GithubProfile = {
	readonly id: bigint;
	readonly login: string;
	readonly avatarUrl: string;
};

export interface GithubClient {
	exchange(code: string, verifier: string): Promise<AccessToken>;
	fetchProfile(token: AccessToken): Promise<GithubProfile>;
}
