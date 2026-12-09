// 세션과 사용자에서 행위자를 조립한다. 관리자 여부는 호출자가 AdminPolicy 로 판정해 넘긴다.

import {
	type Actor,
	AdminActor,
	AnonymousActor,
	UserActor,
} from "../domain/actor.ts";
import { ActorKey } from "../domain/actor-key.ts";
import type { Session } from "../domain/session.ts";
import type { UserAccount } from "../domain/user-account.ts";

export class ActorFactory {
	build(session: Session, user: UserAccount | null, isAdmin: boolean): Actor {
		// 직접 작성(H): 토큰 절약으로 간단한 코드 작성은 수기로 한다.
		if (user === null) {
			const anon = new AnonymousActor({
				actorKey: ActorKey.forSession(session.id),
				sessionId: session.id,
			});
			return anon;
		}

		// AI 수정: `if(isAdmin){` 를 biome 포맷에 맞춰 `if (isAdmin) {` 로 정리했다(동작 변경 없음).
		if (isAdmin) {
			const admin = new AdminActor({
				actorKey: ActorKey.forUser(user.id),
				sessionId: session.id,
				userId: user.id,
				githubId: user.githubId,
				displayName: user.displayName,
			});
			return admin;
		}

		return new UserActor({
			actorKey: ActorKey.forUser(user.id),
			sessionId: session.id,
			userId: user.id,
			githubId: user.githubId,
			displayName: user.displayName,
		});
		// 직접 작성 끝
	}
}
