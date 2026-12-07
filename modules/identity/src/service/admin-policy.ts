// 관리자 판정 — 로그인 이름이 아니라 GitHub 숫자 ID 로 가른다.
// 스켈레톤(S2-4): 본문은 아직 없다.
import type { GithubId } from "../domain/github-id";

export class AdminPolicy {
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #adminIds: ReadonlySet<bigint>;

	constructor(adminIds: ReadonlySet<bigint>) {
		this.#adminIds = adminIds;
	}

	isAdmin(_githubId: GithubId): boolean {
		throw new Error("not implemented: S2-4 AdminPolicy.isAdmin");
	}
}
