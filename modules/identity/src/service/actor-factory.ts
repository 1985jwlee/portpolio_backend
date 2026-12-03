// 세션과 사용자에서 행위자를 조립한다. 관리자 여부는 호출자가 AdminPolicy 로 판정해 넘긴다.
// 스켈레톤(S2-1): 본문은 아직 없다.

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
	// 직접 작성(H): `static` 키워드 하나 — 상태·의존이 없어 인스턴스 없이 외부에서 바로 부르려고 붙였다(DV-045).
	static build(
		// 직접 작성 끝
		_session: Session,
		_user: UserAccount | null,
		_isAdmin: boolean,
	): Actor {
		// 직접 작성(H): 토큰 절약으로 간단한 코드 작성은 수기로 한다.
		if (_user === null) {
			const anon = new AnonymousActor({
				actorKey: ActorKey.forSession(_session.id),
				sessionId: _session.id,
			});
			return anon;
		}

		// AI 수정: `if(_isAdmin){` 를 biome 포맷에 맞춰 `if (_isAdmin) {` 로 정리했다(동작 변경 없음).
		if (_isAdmin) {
			const admin = new AdminActor({
				actorKey: ActorKey.forUser(_user.id),
				sessionId: _session.id,
				userId: _user.id,
				githubId: _user.githubId,
				displayName: _user.displayName,
			});
			return admin;
		}

		const user = new UserActor({
			actorKey: ActorKey.forUser(_user.id),
			sessionId: _session.id,
			userId: _user.id,
			githubId: _user.githubId,
			displayName: _user.displayName,
		});
		return user;
		// 직접 작성 끝
	}
}
