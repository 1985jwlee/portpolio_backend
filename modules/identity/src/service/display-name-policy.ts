// 로그인 사용자의 기본 표시 이름 정책 — GitHub 로그인 이름에서 만든다. 난수는 seed 인자로 받는다.
import { DisplayName } from "../domain/display-name";

const MAX_CODE_POINTS = 20;
const SEED_TAIL_LENGTH = 4;

export class DisplayNamePolicy {
	/**
	 * 로그인 이름을 NFC 로 정규화해 앞 20 코드포인트를 쓴다. 이름 규칙에 걸리면 `user-` + seed 의 끝 4자로 대신한다.
	 * seed 는 새 사용자 id 다 — UUIDv7 앞부분은 시각이라 같은 시각의 가입이 겹치므로 끝을 쓴다.
	 */
	fromGithubLogin(login: string, seed: string): DisplayName {
		const clipped = [...login.normalize("NFC")]
			.slice(0, MAX_CODE_POINTS)
			.join("");
		const direct = DisplayName.create(clipped);
		if (direct.ok) {
			return direct.value;
		}
		const fallback = DisplayName.create(
			`user-${seed.slice(-SEED_TAIL_LENGTH)}`,
		);
		if (!fallback.ok) {
			// seed 가 비었거나 제어문자를 담았다 — 호출자 버그라 조용히 넘기지 않는다.
			throw fallback.error;
		}
		return fallback.value;
	}
}
