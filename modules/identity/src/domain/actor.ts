// 행위자 — 요청을 보낸 익명 세션 또는 로그인 사용자.
// 스켈레톤(S2-1): 메서드 본문은 아직 없다. 생성자는 대입만 한다.
import { ValueObject } from "@pf/kernel";
import type { DisplayName } from "./display-name";
import type { GithubId } from "./github-id";
import type { SessionId } from "./session-id";
import type { UserId } from "./user-id";

export class ActorKey extends ValueObject<string> {
	private constructor(value: string) {
		super(value);
	}

	/** `session:<id>` */
	static forSession(_id: SessionId): ActorKey {
		throw new Error("not implemented: S2-1 ActorKey.forSession");
	}

	/** `user:<id>` */
	static forUser(_id: UserId): ActorKey {
		throw new Error("not implemented: S2-1 ActorKey.forUser");
	}

	kind(): "session" | "user" {
		throw new Error("not implemented: S2-1 ActorKey.kind");
	}
}

export type ActorProps = {
	readonly actorKey: ActorKey;
	readonly sessionId: SessionId;
	readonly isAdmin: boolean;
};

export type UserActorFields = {
	readonly userId: UserId;
	readonly githubId: GithubId;
	readonly displayName: DisplayName;
};

export abstract class Actor {
	abstract readonly kind: "anonymous" | "user";
	readonly actorKey: ActorKey;
	readonly sessionId: SessionId;
	readonly isAdmin: boolean;

	protected constructor(props: ActorProps) {
		this.actorKey = props.actorKey;
		this.sessionId = props.sessionId;
		this.isAdmin = props.isAdmin;
	}

	canEdit(_authorUserId: UserId | null): boolean {
		throw new Error("not implemented: S2-4 Actor.canEdit");
	}
}

export class AnonymousActor extends Actor {
	readonly kind = "anonymous";

	constructor(props: Omit<ActorProps, "isAdmin">) {
		super({ ...props, isAdmin: false });
	}
}

export class UserActor extends Actor {
	readonly kind = "user";
	readonly userId: UserId;
	readonly githubId: GithubId;
	readonly displayName: DisplayName;

	constructor(props: ActorProps & UserActorFields) {
		super(props);
		this.userId = props.userId;
		this.githubId = props.githubId;
		this.displayName = props.displayName;
	}
}

export class AdminActor extends UserActor {
	constructor(props: Omit<ActorProps, "isAdmin"> & UserActorFields) {
		super({ ...props, isAdmin: true });
	}
}
