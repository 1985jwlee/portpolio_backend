import type { Session } from "../domain/session";
import type { TokenHash } from "../domain/token-hash";
import type { UserAccount } from "../domain/user-account";

/** 세션과 그 소유 사용자. 익명 세션이거나 사용자 행이 없으면 `user` 는 null 이다. */
export type SessionWithUser = {
	readonly session: Session;
	readonly user: UserAccount | null;
};

/** 세션 읽기 포트. 오류는 `AppError` 를 던진다 — 일시 장애면 `TransientError` 다. */
export interface SessionLookup {
	/**
	 * 토큰 해시로 세션과 사용자를 찾는다. 없으면 null 이다.
	 * 만료 여부는 판정하지 않는다 — 호출자(usecase)가 `now` 로 판정한다.
	 * 로그인 세션인데 사용자 행이 없으면 세션과 `user: null` 을 돌려준다.
	 */
	findWithUserByTokenHash(hash: TokenHash): Promise<SessionWithUser | null>;
}
