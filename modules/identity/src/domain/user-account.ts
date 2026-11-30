// 사용자 계정 도메인 — GitHub 로그인으로 만들어지는 계정과 그 값 객체.
// 스켈레톤(S2-1): 메서드 본문은 아직 없다.
import {
	AggregateRoot,
	type Instant,
	type Result,
	type Uuid,
	ValueObject,
} from "@pf/kernel";
import type { InvalidDisplayNameError } from "./errors.ts";

export class UserId extends ValueObject<Uuid> {
	private constructor(value: Uuid) {
		super(value);
	}

	static of(_value: Uuid): UserId {
		throw new Error("not implemented: S2-1 UserId.of");
	}
}

export class GithubId extends ValueObject<bigint> {
	private constructor(value: bigint) {
		super(value);
	}

	static of(_value: bigint): GithubId {
		throw new Error("not implemented: S2-3 GithubId.of");
	}
}

export class DisplayName extends ValueObject<string> {
	private constructor(value: string) {
		super(value);
	}

	/** 길이 규칙(2~20자)은 구현 행(S2-3)이 정한다. */
	static create(_raw: string): Result<DisplayName, InvalidDisplayNameError> {
		throw new Error("not implemented: S2-3 DisplayName.create");
	}
}

export type UserAccountProps = {
	readonly id: UserId;
	readonly githubId: GithubId;
	readonly login: string;
	readonly displayName: DisplayName;
	readonly createdAt: Instant;
	readonly lastLoginAt: Instant;
};

export class UserAccount extends AggregateRoot<UserId> {
	readonly githubId: GithubId;
	readonly login: string;
	readonly displayName: DisplayName;
	readonly createdAt: Instant;
	readonly lastLoginAt: Instant;

	constructor(props: UserAccountProps) {
		super(props.id, 0);
		this.githubId = props.githubId;
		this.login = props.login;
		this.displayName = props.displayName;
		this.createdAt = props.createdAt;
		this.lastLoginAt = props.lastLoginAt;
	}

	recordLogin(_now: Instant, _login: string): UserAccount {
		throw new Error("not implemented: S2-3 UserAccount.recordLogin");
	}

	rename(_name: DisplayName): UserAccount {
		throw new Error("not implemented: S2-3 UserAccount.rename");
	}
}
