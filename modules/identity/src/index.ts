// 공개 표면 — 이 파일이 identity 모듈이 내보내는 이름의 유일한 목록이다. `export *` 를 쓰지 않는다.
// 어댑터(adapter/)는 내보내지 않는다 — 조립 루트가 깊은 경로로 직접 임포트한다(B6).

export { ActorKey } from "./domain/actor-key";
export { DisplayName } from "./domain/display-name";
export { GithubId } from "./domain/github-id";
export { RawSessionToken } from "./domain/raw-session-token";
export { Session } from "./domain/session";
export { SessionId } from "./domain/session-id";
export { TokenHash } from "./domain/token-hash";
export { UserAccount } from "./domain/user-account";
export { UserId } from "./domain/user-id";
export type {
	SessionLookup,
	SessionWithUser,
} from "./port/session-lookup";
export type { SessionRepository } from "./port/session-repository";
export type { TokenGenerator } from "./port/token-generator";
export type { TokenHasher } from "./port/token-hasher";
export { SessionPolicy } from "./service/session-policy";
export type { IssuedSession } from "./usecase/command/issue-anonymous-session";
export { IssueAnonymousSession } from "./usecase/command/issue-anonymous-session";
export { TouchSession } from "./usecase/command/touch-session";
export type { ResolveOutcome } from "./usecase/query/resolve-session";
export { ResolveSession } from "./usecase/query/resolve-session";
