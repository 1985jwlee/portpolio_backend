import { type Uuid, ValueObject } from "@pf/kernel";

/** 로그인 사용자 식별자. 형식은 검증하지 않는다 — kernel `Uuid` 와 같다. */
export class UserId extends ValueObject<Uuid> {
	protected constructor(value: Uuid) {
		super(value);
	}

	static of(uuid: Uuid): UserId {
		return new UserId(uuid);
	}
}
