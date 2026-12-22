// GitHub OAuth 클라이언트 포트 — 외부 API 를 부르며 DB 표는 건드리지 않는다.
// 신호는 호출자(콜백 usecase)의 마감 하나다.
// 직접 작성(H): 어댑터에 자체 시간 상한이 없다 — 호출자가 반드시 마감 있는 신호를 넘긴다
// 신호가 없거나 마감이 없으면 Bun 의 연결 한도 말고는 끊기지 않는다.
// 현재 호출자: 콜백 usecase 하나가 exchange·fetchProfile 두 호출에 같은 신호를 나눠 쓴다.
// 직접 작성 끝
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
