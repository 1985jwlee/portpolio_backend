import { AggregateRoot, type Instant, type Uuid } from "@pf/kernel";
import { ActorKey } from "./actor-key";
import type { SessionId } from "./session-id";
import type { TokenHash } from "./token-hash";
import type { UserId } from "./user-id";

export type SessionProps = {
	readonly id: SessionId;
	readonly tokenHash: TokenHash;
	/** 익명 세션이면 null. */
	readonly userId: UserId | null;
	readonly createdAt: Instant;
	readonly lastSeenAt: Instant;
	readonly expiresAt: Instant;
};

/**
 * 세션. 값은 바뀌지 않고 `touch`·`revoke` 는 새 세션을 돌려준다.
 * 시각(`Instant`)은 `Date` 라 호출자가 돌려받은 값을 바꾸지 않는다는 약속 위에 있다.
 * 모든 시각 비교는 호출자가 넘긴 `now` 로 한다 — 이 클래스는 시계를 읽지 않는다.
 */
export class Session extends AggregateRoot<SessionId> {
	readonly tokenHash: TokenHash;
	readonly userId: UserId | null;
	readonly createdAt: Instant;
	readonly lastSeenAt: Instant;
	readonly expiresAt: Instant;

	// 버전은 0 으로 고정한다 — 세션은 낙관적 잠금 대상이 아니다(F10 §2.1·§3.5).
	protected constructor(props: SessionProps) {
		super(props.id, 0);
		this.tokenHash = props.tokenHash;
		this.userId = props.userId;
		this.createdAt = props.createdAt;
		this.lastSeenAt = props.lastSeenAt;
		this.expiresAt = props.expiresAt;
	}

	static of(props: SessionProps): Session {
		return new Session(props);
	}

	isAnonymous(): boolean {
		return this.userId === null;
	}

	/** 만료 시각 이후(같은 시각 포함)면 만료다 — SQL 의 `expires_at <= now` 와 같은 판정이다. */
	isExpired(now: Instant): boolean {
		// `<=` 를 쓰지 않고 `>` 의 부정으로 쓴 것은 의도다 — 잘못된 시각(Invalid Date, NaN)은 어떤 비교도 false 라 `<=` 로는 영원히 만료되지 않는다. 이 형태는 그런 값을 만료로 본다(fail-closed).
		return !(this.expiresAt.getTime() > now.getTime());
	}

	/** 마지막 사용 후 간격 이상 지났으면(경계 포함) 갱신 대상이다 — UPDATE 조건 `last_seen_at <= now - interval` 과 같다. */
	needsTouch(now: Instant, intervalMs: number): boolean {
		return this.lastSeenAt.getTime() <= now.getTime() - intervalMs;
	}

	/** 마지막 사용 시각을 now 로, 만료를 now + ttl 로 옮긴 새 세션. */
	touch(now: Instant, ttlMs: number): Session {
		return Session.of({
			...this.props(),
			lastSeenAt: now,
			expiresAt: new Date(now.getTime() + ttlMs),
		});
	}

	/** 폐기는 즉시 만료다. */
	revoke(now: Instant): Session {
		return Session.of({ ...this.props(), expiresAt: now });
	}

	actorKey(): ActorKey {
		return this.userId === null
			? ActorKey.forSession(this.id)
			: ActorKey.forUser(this.userId);
	}

	private props(): SessionProps {
		return {
			id: this.id,
			tokenHash: this.tokenHash,
			userId: this.userId,
			createdAt: this.createdAt,
			lastSeenAt: this.lastSeenAt,
			expiresAt: this.expiresAt,
		};
	}
}

/** 세션 폐기 범위(ID-11). 경계 입력이라 식별자는 문자열로 받는다. */
export type RevokeScope =
	| { readonly kind: "all" }
	| { readonly kind: "user"; readonly userId: Uuid }
	| { readonly kind: "session"; readonly sessionId: Uuid };
