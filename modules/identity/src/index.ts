// 공개 표면 — 이 파일이 identity 모듈이 내보내는 이름의 유일한 목록이다. `export *` 를 쓰지 않는다.
// 어댑터(adapter/)는 내보내지 않는다 — 조립 루트가 깊은 경로로 직접 임포트한다(B6).

export { Actor } from "./domain/actor";
export { ActorKey } from "./domain/actor-key";
export { DisplayName } from "./domain/display-name";
export {
	InvalidDisplayNameError,
	LoginRequiredError,
} from "./domain/errors";
export { GithubId } from "./domain/github-id";
export { RawSessionToken } from "./domain/raw-session-token";
export type { RevokeScope } from "./domain/session";
export { Session } from "./domain/session";
export { SessionId } from "./domain/session-id";
export { TokenHash } from "./domain/token-hash";
export { UserAccount } from "./domain/user-account";
export { UserId } from "./domain/user-id";
export type { GithubClient } from "./port/github-client";
export type { IdentityIdempotencyStore } from "./port/idempotency-store";
export type {
	SessionLookup,
	SessionWithUser,
} from "./port/session-lookup";
export type { SessionRepository } from "./port/session-repository";
export type { TokenGenerator } from "./port/token-generator";
export type { TokenHasher } from "./port/token-hasher";
export type { UserRepository } from "./port/user-repository";
export { ActorFactory } from "./service/actor-factory";
export { AdminPolicy } from "./service/admin-policy";
export { AnonymousNamePolicy } from "./service/anonymous-name-policy";
export { DisplayNamePolicy } from "./service/display-name-policy";
export { PkceService } from "./service/pkce-service";
export { ReturnToSanitizer } from "./service/return-to-sanitizer";
export { SessionPolicy } from "./service/session-policy";
export { BeginGithubLogin } from "./usecase/command/begin-github-login";
export { CompleteGithubLogin } from "./usecase/command/complete-github-login";
export type { IssuedSession } from "./usecase/command/issue-anonymous-session";
export { IssueAnonymousSession } from "./usecase/command/issue-anonymous-session";
export { Logout } from "./usecase/command/logout";
export type {
	RevokeInput,
	RevokeResult,
} from "./usecase/command/revoke-sessions";
export { RevokeSessions } from "./usecase/command/revoke-sessions";
export { TouchSession } from "./usecase/command/touch-session";
export { UpdateProfile } from "./usecase/command/update-profile";
export type { CookieSpec } from "./usecase/cookie-spec";
export type { MeView } from "./usecase/query/get-me";
export { GetMe } from "./usecase/query/get-me";
export type { ResolveOutcome } from "./usecase/query/resolve-session";
export { ResolveSession } from "./usecase/query/resolve-session";
