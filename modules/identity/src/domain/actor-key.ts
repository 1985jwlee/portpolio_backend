import { ValueObject } from "@pf/kernel";
import type { SessionId } from "./session-id";
import type { UserId } from "./user-id";

export type ActorKind = "session" | "user";

/** 속도 제한·감사에서 행위자를 가리키는 키 — 익명은 `session:<id>`, 로그인은 `user:<id>`. */
export class ActorKey extends ValueObject<string> {
	readonly #kind: ActorKind;
	// 직접 작성(H): 토큰 절약으로 간단한 코드 작성은 수기로 한다.
	// id를 읽어올 방법이 존재하지 않아 id 변수를 추가.
	readonly #id: string;
	// 직접 작성 끝

	protected constructor(kind: ActorKind, id: string) {
		super(`${kind}:${id}`);
		this.#kind = kind;
		// 직접 작성(H): 토큰 절약으로 간단한 코드 작성은 수기로 한다.
		this.#id = id;
		// 직접 작성 끝
	}
	// 직접 작성(H): 토큰 절약으로 간단한 코드 작성은 수기로 한다.
	static forSession(id: SessionId): ActorKey {
		return new ActorKey("session", id.value);
	}

	static forUser(id: UserId): ActorKey {
		return new ActorKey("user", id.value);
	}

	kind(): ActorKind {
		return this.#kind;
	}
	// 직접 작성 끝

	// 직접 작성(H): 토큰 절약으로 간단한 코드 작성은 수기로 한다.
	// id가 private 이므로 ActorKey에서 id를 알 수 없다. 따라서 id 획득 함수 추가.
	id(): string {
		return this.#id;
	}
	// 직접 작성 끝
}
