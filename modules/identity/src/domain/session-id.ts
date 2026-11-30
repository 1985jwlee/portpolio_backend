import { type Uuid, ValueObject } from "@pf/kernel";

/** 세션 식별자. 형식은 검증하지 않는다 — kernel `Uuid` 와 같다. */
export class SessionId extends ValueObject<Uuid> {
	protected constructor(value: Uuid) {
		super(value);
	}

	static of(uuid: Uuid): SessionId {
		return new SessionId(uuid);
	}
}
