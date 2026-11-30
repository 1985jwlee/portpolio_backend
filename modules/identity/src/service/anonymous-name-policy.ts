// 익명 표시 이름 정책 — 세션 식별자에서 이름을 정한다.
// 스켈레톤(S2-2): 본문은 아직 없다.
import type { SessionId } from "../domain/session.ts";
import type { DisplayName } from "../domain/user-account.ts";

export class AnonymousNamePolicy {
	nameFor(_sessionId: SessionId): DisplayName {
		throw new Error("not implemented: S2-2 AnonymousNamePolicy.nameFor");
	}
}
