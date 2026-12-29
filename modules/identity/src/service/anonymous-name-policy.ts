// 익명 표시 이름 정책 — 세션 식별자에서 이름을 정한다.

import { Result } from "@pf/kernel";
import { DisplayName } from "../domain/display-name";
import type { SessionId } from "../domain/session-id";

const SUFFIX_LENGTH = 4;

export class AnonymousNamePolicy {
	/** 같은 세션 id 는 항상 같은 이름이다 — 저장하지 않는 파생값이다. */
	nameFor(sessionId: SessionId): DisplayName {
		// 정적 일회 호출만 쓴다 — `new CryptoHasher().update()` 는 service 경로에서 B11-write 위반이다.
		const digest = Bun.CryptoHasher.hash("sha256", sessionId.value, "hex");
		// web 의 `guestSuffix` 가 이 형식을 읽어 영어 화면 이름을 바꾼다 — 형식을 바꾸면 함께 고친다.
		// "손님-" + 16진 4자는 항상 DisplayName 규칙(2~20자)을 통과한다.
		return Result.unwrapOrThrow(
			DisplayName.create(`손님-${digest.slice(0, SUFFIX_LENGTH)}`),
		);
	}
}
