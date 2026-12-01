// 사용자 쓰기 포트 — identity.user_account 를 바꾼다. 모든 메서드가 트랜잭션을 첫 인자로 받는다.
import type { TxContext } from "@pf/db";
import type { Instant } from "@pf/kernel";
import type { DisplayName } from "../domain/display-name";
import type { UserAccount } from "../domain/user-account";
import type { UserId } from "../domain/user-id";
import type { GithubProfile } from "./github-client.ts";

export interface UserRepository {
	upsertByGithubId(
		tx: TxContext,
		profile: GithubProfile,
		now: Instant,
		newId: UserId,
		defaultName: DisplayName,
	): Promise<UserAccount>;
	findById(tx: TxContext, id: UserId): Promise<UserAccount | null>;
	updateDisplayName(
		tx: TxContext,
		id: UserId,
		name: DisplayName,
	): Promise<UserAccount | null>;
}
