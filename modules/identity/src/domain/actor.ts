// 행위자 — 요청을 보낸 익명 세션 또는 로그인 사용자.
// 관리자 여부와 수정 권한(canEdit)은 클래스가 정한다 — 생성자는 대입만 한다.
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
	canEdit(authorUserId: UserId | null): boolean {
		if (this.kind === "anonymous") return false;
		if (authorUserId === null) return false;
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

// 로그인 행위자의 공통 기반 — kind 와 세 필드의 선언·대입을 한 곳에 둔다(TD 13-4).
// isAdmin 은 여기서 정하지 않고 하위 클래스(UserActor·AdminActor)가 기반 생성자에 넘긴다.
export abstract class LoggedInActor extends Actor {
	readonly kind = "user";
	readonly userId: UserId;
	readonly githubId: GithubId;
	readonly displayName: DisplayName;

	protected constructor(props: ActorProps & UserActorFields, isAdmin: boolean) {
		super(props, isAdmin);
		this.userId = props.userId;
		this.githubId = props.githubId;
		this.displayName = props.displayName;
	}
}

export class UserActor extends LoggedInActor {
	constructor(props: ActorProps & UserActorFields) {
		// 직접 작성(H): UserActor 는 항상 isAdmin=false 로 만든다.
		super(props, false);
		// 직접 작성 끝
	}

	// 직접 작성(H): 익명은 항상 false, 관리자는 숨김(AC 006)만 하고 수정은 못함. 수정은 일반 유저가 본인 계정일때만.
	override canEdit(authorUserId: UserId): boolean {
		// AI 수정: 아래 authorUserId.value 가 null 에서 안전한 이유를 적었다(코드는 바꾸지 않음).
		// 아래 super.canEdit 호출이 인자 null 을 먼저 걸러(기반 canEdit 의 null 가드) false 를 내고, 그 결과를 받는 if (sp === false) 가 반환하므로 .value 에 null 이 닿지 않는다.
		// 이 순서(super 먼저)를 바꾸거나 기반 가드·if (sp === false) 를 지우면 TypeError 가 나고, 시험 policies.test.ts 의 Actor 타입 canEdit(null) 단언이 그것을 잡는다.
		const sp = super.canEdit(authorUserId);
		if (sp === false) return false;
		if (this.userId.value === authorUserId.value) return true;
		return false;
	}
	// 직접 작성 끝
}

// 직접 작성(H): AdminActor 가 UserActor 가 아니라 Actor 를 직접 상속하고 isAdmin=true 로 만든다.
// AI 수정: 이제 LoggedInActor(Actor 의 추상 하위)를 거쳐 상속한다 — 여전히 UserActor 의 하위가 아니다(DV-044 취지 유지, TD 13-4).
export class AdminActor extends LoggedInActor {
	// AI 수정: kind·userId·githubId·displayName 선언과 세 필드 대입을 지웠다 — LoggedInActor 생성자로 옮겼다(TD 13-4).
	constructor(props: ActorProps & UserActorFields) {
		super(props, true);
	}
}
// 직접 작성 끝
