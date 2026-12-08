// 행위자 — 요청을 보낸 익명 세션 또는 로그인 사용자.
// 스켈레톤(S2-1): 메서드 본문은 아직 없다. 생성자는 대입만 한다.
// 직접 작성(H): actor.ts 안의 중복 ActorKey 정의를 지우고 actor-key.ts 의 것을 import 한다.
// AI 수정: `import { ActorKey }` 를 `import type { ActorKey }` 로 바꿨다(타입으로만 쓰임, biome useImportType — 커밋 e42b513).
import type { ActorKey } from "./actor-key";
// 직접 작성 끝
import type { DisplayName } from "./display-name";
import type { GithubId } from "./github-id";
import type { SessionId } from "./session-id";
import type { UserId } from "./user-id";

export type ActorProps = {
	// 직접 작성(H): isAdmin 을 props 로 받지 않는다 — 관리자 여부는 클래스(AdminActor)가 정한다.
	readonly actorKey: ActorKey;
	readonly sessionId: SessionId;
	// 직접 작성 끝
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

	// 직접 작성(H): isAdmin 을 props 가 아니라 별도 인자로 받는다.
	protected constructor(props: ActorProps, isAdmin: boolean) {
		this.actorKey = props.actorKey;
		this.sessionId = props.sessionId;
		this.isAdmin = isAdmin;
	}
	// 직접 작성 끝

	// 직접 작성(H): 익명은 항상 false, 관리자는 숨김(AC 006)만 하고 수정은 못함. 수정은 일반 유저가 본인 계정일때만.
	canEdit(_authorUserId: UserId | null): boolean {
		if (this.kind === "anonymous") return false;
		if (this.isAdmin) return false;
		if (this instanceof UserActor) return true;
		return false;
	}
	// 직접 작성 끝
}

export class AnonymousActor extends Actor {
	readonly kind = "anonymous";

	// 직접 작성(H): AnonymousActor 는 항상 isAdmin=false 로 만든다.
	constructor(props: ActorProps) {
		super(props, false);
	}
	// 직접 작성 끝
}

export class UserActor extends Actor {
	readonly kind = "user";
	readonly userId: UserId;
	readonly githubId: GithubId;
	readonly displayName: DisplayName;

	constructor(props: ActorProps & UserActorFields) {
		// 직접 작성(H): UserActor 는 항상 isAdmin=false 로 만든다.
		super(props, false);
		// 직접 작성 끝
		this.userId = props.userId;
		this.githubId = props.githubId;
		this.displayName = props.displayName;
	}

	// 직접 작성(H): 익명은 항상 false, 관리자는 숨김(AC 006)만 하고 수정은 못함. 수정은 일반 유저가 본인 계정일때만.
	override canEdit(_authorUserId: UserId | null): boolean {
		const sp = super.canEdit(_authorUserId);
		if (_authorUserId === null) return false;
		if (sp === false) return false;
		if (this.userId.value === _authorUserId.value) return true;
		return false;
	}
	// 직접 작성 끝
}

// 직접 작성(H): AdminActor 가 UserActor 가 아니라 Actor 를 직접 상속하고 isAdmin=true 로 만든다.
export class AdminActor extends Actor {
	readonly kind = "user";
	readonly userId: UserId;
	readonly githubId: GithubId;
	readonly displayName: DisplayName;
	constructor(props: ActorProps & UserActorFields) {
		super(props, true);
		this.userId = props.userId;
		this.githubId = props.githubId;
		this.displayName = props.displayName;
	}
}
// 직접 작성 끝
