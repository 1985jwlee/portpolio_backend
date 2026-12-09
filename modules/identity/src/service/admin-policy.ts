// 관리자 판정 — 로그인 이름이 아니라 GitHub 숫자 ID 로 가른다.
// 스켈레톤(S2-4): 본문은 아직 없다.
import type { GithubId } from "../domain/github-id";

export class AdminPolicy {
	readonly #adminIds: ReadonlySet<bigint>;

	constructor(adminIds: ReadonlySet<bigint>) {
		// 직접 작성(H): 관리자 계정 Set 의 방어적 복사.
		this.#adminIds = new Set<bigint>(adminIds);
		// 직접 작성 끝
	}

	isAdmin(githubId: GithubId): boolean {
		// 직접 작성(H): 관리자 계정의 githubId가 존재하는지를 리턴
		return this.#adminIds.has(githubId.value);
		// 직접 작성 끝
	}
}
