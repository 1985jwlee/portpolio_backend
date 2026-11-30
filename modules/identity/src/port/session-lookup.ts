// 세션 읽기 포트 — 인증 조회 예외(X4)로 identity.session 과 identity.user_account 를 함께 읽는다.
// 읽기 전용이라 트랜잭션을 받지 않는다.
import type { Session, TokenHash } from "../domain/session.ts";
import type { UserAccount } from "../domain/user-account.ts";

/** 익명 세션은 사용자가 없으므로 user 는 null 이다. */
export type SessionWithUser = {
	readonly session: Session;
	readonly user: UserAccount | null;
};

export interface SessionLookup {
	findByTokenHash(hash: TokenHash): Promise<Session | null>;
	findWithUserByTokenHash(hash: TokenHash): Promise<SessionWithUser | null>;
}
