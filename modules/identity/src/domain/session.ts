// 세션 도메인 — 식별자·토큰 값 객체와 세션 애그리거트, 폐기 범위.
// 스켈레톤(S2-1): 메서드 본문은 아직 없다. 규칙은 각 행(S2-1~S2-6)이 채운다.
import {
	AggregateRoot,
	type Instant,
	type Uuid,
	ValueObject,
} from "@pf/kernel";
import type { ActorKey } from "./actor.ts";
import type { UserId } from "./user-account.ts";

export class SessionId extends ValueObject<Uuid> {
	private constructor(value: Uuid) {
		super(value);
	}

	static of(_value: Uuid): SessionId {
		throw new Error("not implemented: S2-1 SessionId.of");
	}
}

export class TokenHash extends ValueObject<Uint8Array> {
	private constructor(bytes: Uint8Array) {
		super(bytes);
	}

	/** 32 바이트 해시. */
	static of(_bytes: Uint8Array): TokenHash {
		throw new Error("not implemented: S2-1 TokenHash.of");
	}

	// 기본 equals 는 Object.is 라 바이트 배열에는 맞지 않아 덮는다.
	override equals(_other: ValueObject<Uint8Array>): boolean {
		throw new Error("not implemented: S2-1 TokenHash.equals");
	}
}

export class RawSessionToken extends ValueObject<string> {
	private constructor(value: string) {
		super(value);
	}

	static of(_value: string): RawSessionToken {
		throw new Error("not implemented: S2-1 RawSessionToken.of");
	}

	/** 로그에 새지 않도록 마스킹한다. */
	override toString(): string {
		throw new Error("not implemented: S2-1 RawSessionToken.toString");
	}

	reveal(): string {
		throw new Error("not implemented: S2-1 RawSessionToken.reveal");
	}
}

export type SessionProps = {
	readonly id: SessionId;
	readonly tokenHash: TokenHash;
	/** null 이면 익명 세션이다. */
	readonly userId: UserId | null;
	readonly createdAt: Instant;
	readonly lastSeenAt: Instant;
	readonly expiresAt: Instant;
};

export class Session extends AggregateRoot<SessionId> {
	readonly tokenHash: TokenHash;
	readonly userId: UserId | null;
	readonly createdAt: Instant;
	readonly lastSeenAt: Instant;
	readonly expiresAt: Instant;

	// version 은 쓰지 않는다(F10 §2.1).
	constructor(props: SessionProps) {
		super(props.id, 0);
		this.tokenHash = props.tokenHash;
		this.userId = props.userId;
		this.createdAt = props.createdAt;
		this.lastSeenAt = props.lastSeenAt;
		this.expiresAt = props.expiresAt;
	}

	isAnonymous(): boolean {
		throw new Error("not implemented: S2-1 Session.isAnonymous");
	}

	isExpired(_now: Instant): boolean {
		throw new Error("not implemented: S2-1 Session.isExpired");
	}

	needsTouch(_now: Instant, _intervalMs: number): boolean {
		throw new Error("not implemented: S2-1 Session.needsTouch");
	}

	touch(_now: Instant, _ttlMs: number): Session {
		throw new Error("not implemented: S2-1 Session.touch");
	}

	revoke(_now: Instant): Session {
		throw new Error("not implemented: S2-6 Session.revoke");
	}

	actorKey(): ActorKey {
		throw new Error("not implemented: S2-1 Session.actorKey");
	}
}

/** 세션 폐기 범위(ID-11). 경계 입력이라 식별자는 문자열로 받는다. */
export type RevokeScope =
	| { readonly kind: "all" }
	| { readonly kind: "user"; readonly userId: Uuid }
	| { readonly kind: "session"; readonly sessionId: Uuid };
