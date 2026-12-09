// 관리자 판정 — 로그인 이름이 아니라 GitHub 숫자 ID 로 가른다.
// 허용 목록은 생성 시점에 복사해 쥔다 — 조립 쪽이 나중에 원본 Set 을 바꿔도 판정이 달라지지 않게 하려는 것이다.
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
