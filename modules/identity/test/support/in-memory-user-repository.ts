// 시험용 사용자 저장소 — Pg 구현과 같은 upsert 규칙(display_name 은 갱신하지 않는다)을 메모리에서 흉내 낸다.
import type { TxContext } from "@pf/db";
import { type Instant, Result } from "@pf/kernel";
import type { DisplayName } from "../../src/domain/display-name";
import { GithubId } from "../../src/domain/github-id";
import { UserAccount } from "../../src/domain/user-account";
import type { UserId } from "../../src/domain/user-id";
import type { GithubProfile } from "../../src/port/github-client";
import type { UserRepository } from "../../src/port/user-repository";

export class InMemoryUserRepository implements UserRepository {
	readonly #byGithubId = new Map<bigint, UserAccount>();

	get size(): number {
		return this.#byGithubId.size;
	}

	all(): readonly UserAccount[] {
		return [...this.#byGithubId.values()];
	}

	async upsertByGithubId(
		_tx: TxContext,
		profile: GithubProfile,
		now: Instant,
		newId: UserId,
		defaultName: DisplayName,
	): Promise<UserAccount> {
		const existing = this.#byGithubId.get(profile.id);
		const next = UserAccount.of({
			id: existing?.id ?? newId,
			githubId: existing?.githubId ?? this.#githubIdOf(profile),
			login: profile.login,
			displayName: existing?.displayName ?? defaultName,
			createdAt: existing?.createdAt ?? now,
			lastLoginAt: now,
		});
		this.#byGithubId.set(profile.id, next);
		return next;
	}

	async updateDisplayName(
		_tx: TxContext,
		id: UserId,
		name: DisplayName,
	): Promise<UserAccount | null> {
		for (const [githubId, user] of this.#byGithubId) {
			if (user.id.equals(id)) {
				const next = UserAccount.of({
					id: user.id,
					githubId: user.githubId,
					login: user.login,
					displayName: name,
					createdAt: user.createdAt,
					lastLoginAt: user.lastLoginAt,
				});
				this.#byGithubId.set(githubId, next);
				return next;
			}
		}
		return null;
	}

	#githubIdOf(profile: GithubProfile): GithubId {
		return Result.unwrapOrThrow(GithubId.from(profile.id));
	}
}
