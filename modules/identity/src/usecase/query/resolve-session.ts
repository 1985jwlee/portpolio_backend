import {
	type AppError,
	type Clock,
	type QueryHandler,
	Result,
} from "@pf/kernel";
import { RawSessionToken } from "../../domain/raw-session-token";
import type { Session } from "../../domain/session";
import type { UserAccount } from "../../domain/user-account";
import type { SessionLookup } from "../../port/session-lookup";
import type { TokenHasher } from "../../port/token-hasher";
import type { SessionPolicy } from "../../service/session-policy";
import { captureAppError } from "../capture-app-error";

export type ResolveSessionDeps = {
	readonly lookup: SessionLookup;
	readonly tokenHasher: TokenHasher;
	readonly policy: SessionPolicy;
	readonly clock: Clock;
};

/**
 * 쿠키 값을 세션으로 해석한 결과. `result` 가 F10 §5 의 지표 라벨 근거다 — 로그·지표는 호출자(가드)가 낸다.
 * - malformed: 형식이 틀렸다(조회하지 않는다) · miss: 세션이 없다 · expired: 만료됐다
 * - orphan: 로그인 세션인데 사용자 행이 없다 — 보안상 부재처럼 다루고 호출자가 경고 로그를 남긴다
 */
export type ResolveOutcome =
	| { readonly result: "malformed" }
	| { readonly result: "miss" }
	| { readonly result: "expired" }
	| { readonly result: "orphan" }
	| {
			readonly result: "hit";
			readonly session: Session;
			/** 익명 세션이면 null. */
			readonly user: UserAccount | null;
			/** 마지막 사용 후 갱신 간격이 지났는가. */
			readonly needsTouch: boolean;
	  };

/** 쓰기 포트를 갖지 않는다 — 갱신은 `TouchSession` 이 따로 한다(B3). */
export class ResolveSession
	implements QueryHandler<{ readonly rawToken: unknown }, ResolveOutcome>
{
	readonly #deps: ResolveSessionDeps;

	constructor(deps: ResolveSessionDeps) {
		this.#deps = deps;
	}

	async execute(
		_ctx: unknown,
		input: { readonly rawToken: unknown },
	): Promise<Result<ResolveOutcome, AppError>> {
		const { lookup, tokenHasher, policy, clock } = this.#deps;
		// 쿠키는 외부 입력이다 — 형식이 틀리면 저장소를 부르지 않는다.
		const token = RawSessionToken.from(input.rawToken);
		if (!token.ok) {
			return Result.ok({ result: "malformed" });
		}
		const hash = tokenHasher.hash(token.value);
		const found = await captureAppError(() =>
			lookup.findWithUserByTokenHash(hash),
		);
		if (!found.ok) {
			return found;
		}
		if (found.value === null) {
			return Result.ok({ result: "miss" });
		}
		const { session, user } = found.value;
		const now = clock.now();
		if (session.isExpired(now)) {
			return Result.ok({ result: "expired" });
		}
		if (!session.isAnonymous() && user === null) {
			return Result.ok({ result: "orphan" });
		}
		return Result.ok({
			result: "hit",
			session,
			user,
			needsTouch: policy.shouldTouch(session, now),
		});
	}
}
