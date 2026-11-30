// 로그인 사용자의 기본 표시 이름 정책 — GitHub 로그인 이름에서 만든다.
// 스켈레톤(S2-3): 본문은 아직 없다. 난수는 seed 인자로 받는다.
import type { DisplayName } from "../domain/user-account.ts";

export class DisplayNamePolicy {
	fromGithubLogin(_login: string, _seed: string): DisplayName {
		throw new Error("not implemented: S2-3 DisplayNamePolicy.fromGithubLogin");
	}
}
