import { AggregateRoot, type Instant } from "@pf/kernel";
import type { DisplayName } from "./display-name";
import type { GithubId } from "./github-id";
import type { UserId } from "./user-id";

export type UserAccountProps = {
	readonly id: UserId;
	readonly githubId: GithubId;
	readonly login: string;
	readonly displayName: DisplayName;
	readonly createdAt: Instant;
	readonly lastLoginAt: Instant;
};

/**
 * 로그인 사용자 계정. 지금은 상태와 생성만 갖는다 — 로그인 기록·이름 변경은 그것을 쓰는 usecase 와 함께 더한다.
 */
export class UserAccount extends AggregateRoot<UserId> {
	readonly githubId: GithubId;
	readonly login: string;
	readonly displayName: DisplayName;
	readonly createdAt: Instant;
	readonly lastLoginAt: Instant;

	protected constructor(props: UserAccountProps) {
		super(props.id, 0);
		this.githubId = props.githubId;
		this.login = props.login;
		this.displayName = props.displayName;
		this.createdAt = props.createdAt;
		this.lastLoginAt = props.lastLoginAt;
	}

	static of(props: UserAccountProps): UserAccount {
		return new UserAccount(props);
	}
}
