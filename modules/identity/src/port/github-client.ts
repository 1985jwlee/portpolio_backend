// GitHub OAuth 클라이언트 포트 — 외부 API 를 부르며 DB 표는 건드리지 않는다.
// 신호는 호출자(콜백 usecase)의 마감 하나다. 두 호출이 같은 신호를 나눠 쓴다.
export type AccessToken = { readonly value: string };

export type GithubProfile = {
	readonly id: bigint;
	readonly login: string;
	readonly avatarUrl: string;
};

export interface GithubClient {
	exchange(
		code: string,
		verifier: string,
		signal: AbortSignal,
	): Promise<AccessToken>;
	fetchProfile(token: AccessToken, signal: AbortSignal): Promise<GithubProfile>;
}
