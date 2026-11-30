import { ValueObject } from "@pf/kernel";
import type { SessionId } from "./session-id";
import type { UserId } from "./user-id";

export type ActorKind = "session" | "user";

/** 속도 제한·감사에서 행위자를 가리키는 키 — 익명은 `session:<id>`, 로그인은 `user:<id>`. */
export class ActorKey extends ValueObject<string> {
	readonly #kind: ActorKind;

	protected constructor(kind: ActorKind, id: string) {
		super(`${kind}:${id}`);
		this.#kind = kind;
	}

	static forSession(id: SessionId): ActorKey {
		return new ActorKey("session", id.value);
	}

	static forUser(id: UserId): ActorKey {
		return new ActorKey("user", id.value);
	}

	kind(): ActorKind {
		return this.#kind;
	}
}
