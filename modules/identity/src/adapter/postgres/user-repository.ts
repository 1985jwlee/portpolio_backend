// 사용자 저장소의 Postgres 어댑터 — 모든 메서드가 tx 를 받으므로 생성자가 없다.
// 드라이버 오류는 세션 어댑터와 같은 이유로 비밀·바인드 값이 실리지 않은 AppError 로만 낸다(guarded).
import type { TxContext } from "@pf/db";
import type { Instant } from "@pf/kernel";
import { eq } from "drizzle-orm";
import type { DisplayName } from "../../domain/display-name";
import type { UserAccount } from "../../domain/user-account";
import type { UserId } from "../../domain/user-id";
import type { GithubProfile } from "../../port/github-client.ts";
import type { UserRepository } from "../../port/user-repository.ts";
import { userAccount } from "./schema.ts";
import { guarded, toUser } from "./session-repository.ts";

export class PgUserRepository implements UserRepository {
	async upsertByGithubId(
		tx: TxContext,
		profile: GithubProfile,
		now: Instant,
		newId: UserId,
		defaultName: DisplayName,
	): Promise<UserAccount> {
		// display_name 은 갱신 대상이 아니다 — 사용자가 바꾼 이름을 다시 로그인해도 보존한다(F10 §9).
		const rows = await guarded(() =>
			tx.db
				.insert(userAccount)
				.values({
					id: newId.value,
					githubId: profile.id,
					login: profile.login,
					displayName: defaultName.value,
					createdAt: now,
					lastLoginAt: now,
				})
				.onConflictDoUpdate({
					target: userAccount.githubId,
					set: { login: profile.login, lastLoginAt: now },
				})
				.returning(),
		);
		const row = rows[0];
		if (row === undefined) {
			// upsert 는 항상 한 행을 돌려준다 — 없으면 드라이버 계약 위반이다.
			throw new Error("upsert 가 행을 돌려주지 않았다");
		}
		return toUser(row);
	}

	async updateDisplayName(
		tx: TxContext,
		id: UserId,
		name: DisplayName,
	): Promise<UserAccount | null> {
		const rows = await guarded(() =>
			tx.db
				.update(userAccount)
				.set({ displayName: name.value })
				.where(eq(userAccount.id, id.value))
				.returning(),
		);
		const row = rows[0];
		return row === undefined ? null : toUser(row);
	}
}
