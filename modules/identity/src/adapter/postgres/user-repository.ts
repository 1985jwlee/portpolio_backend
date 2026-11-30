// 사용자 저장소의 Postgres 어댑터 — 모든 메서드가 tx 를 받으므로 생성자가 없다.
// 스켈레톤(S2-3): 본문은 아직 없다.
import type { TxContext } from "@pf/db";
import type { Instant } from "@pf/kernel";
import type { DisplayName } from "../../domain/display-name";
import type { UserAccount } from "../../domain/user-account";
import type { UserId } from "../../domain/user-id";
import type { GithubProfile } from "../../port/github-client.ts";
import type { UserRepository } from "../../port/user-repository.ts";

export class PgUserRepository implements UserRepository {
	async upsertByGithubId(
		_tx: TxContext,
		_profile: GithubProfile,
		_now: Instant,
		_newId: UserId,
		_defaultName: DisplayName,
	): Promise<UserAccount> {
		throw new Error("not implemented: S2-3 PgUserRepository.upsertByGithubId");
	}

	async findById(_tx: TxContext, _id: UserId): Promise<UserAccount | null> {
		throw new Error("not implemented: S2-3 PgUserRepository.findById");
	}

	async updateDisplayName(
		_tx: TxContext,
		_id: UserId,
		_name: DisplayName,
	): Promise<UserAccount | null> {
		throw new Error("not implemented: S2-3 PgUserRepository.updateDisplayName");
	}
}
