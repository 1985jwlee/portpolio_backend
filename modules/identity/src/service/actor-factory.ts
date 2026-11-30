// 세션과 사용자에서 행위자를 조립한다. 관리자 여부는 호출자가 AdminPolicy 로 판정해 넘긴다.
// 스켈레톤(S2-1): 본문은 아직 없다.
import type { Actor } from "../domain/actor.ts";
import type { Session } from "../domain/session.ts";
import type { UserAccount } from "../domain/user-account.ts";

export class ActorFactory {
	build(
		_session: Session,
		_user: UserAccount | null,
		_isAdmin: boolean,
	): Actor {
		throw new Error("not implemented: S2-1 ActorFactory.build");
	}
}
