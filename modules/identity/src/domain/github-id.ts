import { Result, ValidationError, ValueObject } from "@pf/kernel";

/** GitHub 사용자 번호. 양의 bigint 만 받는다. */
export class GithubId extends ValueObject<bigint> {
	protected constructor(value: bigint) {
		super(value);
	}

	/** 외부(GitHub 응답) 값이 지나는 경계라 타입 선언을 믿지 않고 bigint 인지 확인한다. */
	static from(raw: unknown): Result<GithubId, ValidationError> {
		if (typeof raw === "bigint" && raw > 0n) {
			return Result.ok(new GithubId(raw));
		}
		return Result.err(
			new ValidationError({
				message: "GithubId 는 양의 bigint 여야 한다",
				details: { expected: "bigint > 0", actualType: typeof raw },
			}),
		);
	}
}
