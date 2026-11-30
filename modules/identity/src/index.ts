// 공개 표면 — 이 파일이 identity 모듈이 내보내는 이름의 유일한 목록이다. `export *` 를 쓰지 않는다.
// adapter 는 여기서 내보내지 않는다(B6) — 조립 루트가 직접 받는다.

export { Actor } from "./domain/actor.ts";
export type { RevokeScope } from "./domain/session.ts";
export { TokenHash } from "./domain/token-hash.ts";
export { BeginGithubLogin } from "./usecase/command/begin-github-login.ts";
export { CompleteGithubLogin } from "./usecase/command/complete-github-login.ts";
export { IssueAnonymousSession } from "./usecase/command/issue-anonymous-session.ts";
export { Logout } from "./usecase/command/logout.ts";
export type {
	RevokeInput,
	RevokeResult,
} from "./usecase/command/revoke-sessions.ts";
export { RevokeSessions } from "./usecase/command/revoke-sessions.ts";
export { TouchSession } from "./usecase/command/touch-session.ts";
export { UpdateProfile } from "./usecase/command/update-profile.ts";
export type { CookieSpec } from "./usecase/cookie-spec.ts";
export type { MeView } from "./usecase/query/get-me.ts";
export { GetMe } from "./usecase/query/get-me.ts";
export type { ResolvedActor } from "./usecase/query/resolve-session.ts";
export { ResolveSession } from "./usecase/query/resolve-session.ts";
