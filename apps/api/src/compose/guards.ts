// 요청 가드 체인(S2-4·S2-5) — 03 §7.1 · F16 §3.2 · §4.2. 조립 코드라 모듈 구현(@pf/identity)을 임포트할 수 있다(B13).
// SessionGuard 는 S2-2 구현이고 나머지 가드는 스켈레톤이다(name·order 만 값). /api/me 만 SessionGuard 를 직접 부른다.
import {
	type Actor,
	type ActorFactory,
	type AdminPolicy,
	type IssueAnonymousSession,
	type IssuedSession,
	RawSessionToken,
	type ResolveOutcome,
	type ResolveSession,
	type SessionId,
	type TouchSession,
} from "@pf/identity";
import {
	AppError,
	type RateLimiter,
	type RateRule,
	Result,
	UnauthenticatedError,
} from "@pf/kernel";
import type { Logger } from "@pf/observability";

export type RequestContext = {
	readonly request: Request;
	readonly route: string;
	readonly traceId: string;
	readonly actor: Actor | undefined;
	readonly idempotencyKey: string | undefined;
	/** 이 응답이 `Set-Cookie` 로 내릴 세션 쿠키 — 새로 발급했거나 갱신 대상이었을 때만 채운다. */
	readonly setCookie: IssuedSession["cookie"] | undefined;
};

export interface RequestGuard {
	readonly name: string;
	/** 작은 값이 먼저 돈다. */
	readonly order: number;
	check(ctx: RequestContext): Promise<Result<RequestContext, AppError>>;
}

export class GuardChain {
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #guards: readonly RequestGuard[];

	constructor(guards: readonly RequestGuard[]) {
		this.#guards = guards;
	}

	async run(_ctx: RequestContext): Promise<Result<RequestContext, AppError>> {
		throw new Error("not implemented: S2-5 GuardChain.run");
	}
}

export class OriginGuard implements RequestGuard {
	readonly name = "origin";
	readonly order = 10;
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #publicOrigin: string;

	constructor(publicOrigin: string) {
		this.#publicOrigin = publicOrigin;
	}

	async check(_ctx: RequestContext): Promise<Result<RequestContext, AppError>> {
		throw new Error("not implemented: S2-5 OriginGuard.check");
	}
}

export type SessionMode = "required" | "optional" | "issue";

/** 가드가 쓰는 로그 — 시험이 `Logger` 를 만들 수 없어(B13) 구조 타입으로 받는다. */
export type GuardLog = Pick<Logger, "info" | "warn">;

export type SessionGuardDeps = {
	readonly resolve: ResolveSession;
	readonly issue: IssueAnonymousSession;
	readonly touch: TouchSession;
	readonly cookieName: string;
	readonly cookieMaxAgeSeconds: number;
	readonly actorFactory: ActorFactory;
	readonly admin: AdminPolicy;
	readonly log: GuardLog;
};

type HitOutcome = Extract<ResolveOutcome, { readonly result: "hit" }>;

/** 쿠키가 없었으면 `absent`, 있었으면 해석이 부재로 본 이유다(발급 로그의 `outcome`). */
type AbsentReason = "absent" | "malformed" | "miss" | "expired" | "orphan";

export class SessionGuard implements RequestGuard {
	readonly name = "session";
	readonly order = 20;
	readonly #deps: SessionGuardDeps;
	readonly #mode: SessionMode;

	constructor(deps: SessionGuardDeps, mode: SessionMode) {
		this.#deps = deps;
		this.#mode = mode;
	}

	async check(ctx: RequestContext): Promise<Result<RequestContext, AppError>> {
		const { resolve, cookieName, log } = this.#deps;
		const cookie = new Bun.CookieMap(
			ctx.request.headers.get("cookie") ?? "",
		).get(cookieName);
		const resolved = await resolve.execute(undefined, { rawToken: cookie });
		if (!resolved.ok) {
			return resolved;
		}
		const outcome = resolved.value;
		switch (outcome.result) {
			case "hit":
				return Result.ok(this.#withSession(ctx, outcome, cookie));
			case "orphan":
				log.warn("session orphan", { outcome: "orphan" });
				return this.#absent(ctx, "orphan");
			case "malformed":
			case "miss":
			case "expired":
				return this.#absent(ctx, cookie === null ? "absent" : outcome.result);
		}
	}

	#withSession(
		ctx: RequestContext,
		hit: HitOutcome,
		cookie: string | null,
	): RequestContext {
		const { actorFactory, admin } = this.#deps;
		const { session, user } = hit;
		const actor = actorFactory.build(
			session,
			user,
			user !== null && admin.isAdmin(user.githubId),
		);
		if (!hit.needsTouch) {
			return { ...ctx, actor, setCookie: undefined };
		}
		this.#touchWithoutWaiting(session.id);
		return { ...ctx, actor, setCookie: this.#renewedCookie(cookie) };
	}

	// 갱신은 띄우기만 하고 기다리지 않는다(F10 §5·§6) — 요청 응답이 쓰기 지연을 떠안지 않게 한다. 끊긴 갱신은 needsTouch 가 계속 참이라 다음 요청이 다시 한다.
	// 거절 처리기는 필수다 — 없으면 풀이 닫힌 뒤의 실패가 처리되지 않은 거절이 된다.
	#touchWithoutWaiting(sessionId: SessionId): void {
		const { touch, log } = this.#deps;
		touch.execute(undefined, { sessionId }).then(
			(result) => {
				if (!result.ok) {
					log.warn("session touch failed", { "err.code": result.error.code });
				}
			},
			(rejection: unknown) => {
				// 메시지는 싣지 않는다 — 연결 문자열 같은 값이 섞일 수 있다.
				log.warn("session touch failed", {
					"err.code":
						rejection instanceof AppError ? rejection.code : "unknown",
				});
			},
		);
	}

	// 같은 토큰으로 쿠키 수명만 다시 민다 — 갱신 결과는 응답 시점에 모르므로(Q-A3·Q-A4) 결과와 무관하게 내린다.
	#renewedCookie(cookie: string | null): RequestContext["setCookie"] {
		const token = RawSessionToken.from(cookie);
		if (!token.ok) {
			return undefined;
		}
		return {
			name: this.#deps.cookieName,
			value: token.value,
			maxAgeSeconds: this.#deps.cookieMaxAgeSeconds,
		};
	}

	async #absent(
		ctx: RequestContext,
		reason: AbsentReason,
	): Promise<Result<RequestContext, AppError>> {
		switch (this.#mode) {
			case "required":
				return Result.err(
					new UnauthenticatedError({ message: "로그인이 필요하다" }),
				);
			case "optional":
				return Result.ok({ ...ctx, actor: undefined, setCookie: undefined });
			case "issue":
				return this.#issueSession(ctx, reason);
		}
	}

	async #issueSession(
		ctx: RequestContext,
		reason: AbsentReason,
	): Promise<Result<RequestContext, AppError>> {
		const { issue, actorFactory, log } = this.#deps;
		const issued = await issue.execute();
		if (!issued.ok) {
			return issued;
		}
		// 관측용 한 줄 — 세션 id·토큰·사용자 id 는 싣지 않는다.
		log.info("session issued", {
			usecase: "IssueAnonymousSession",
			outcome: reason,
		});
		return Result.ok({
			...ctx,
			actor: actorFactory.build(issued.value.session, null, false),
			setCookie: issued.value.cookie,
		});
	}
}

export class RateLimitGuard implements RequestGuard {
	readonly name = "rate-limit";
	readonly order = 30;
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #limiter: RateLimiter;
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #rule: RateRule | undefined;

	constructor(limiter: RateLimiter, rule: RateRule | undefined) {
		this.#limiter = limiter;
		this.#rule = rule;
	}

	async check(_ctx: RequestContext): Promise<Result<RequestContext, AppError>> {
		throw new Error("not implemented: S2-5 RateLimitGuard.check");
	}
}

export class SchemaGuard implements RequestGuard {
	readonly name = "schema";
	readonly order = 40;
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #requireIdempotencyKey: boolean;

	constructor(requireIdempotencyKey: boolean) {
		this.#requireIdempotencyKey = requireIdempotencyKey;
	}

	async check(_ctx: RequestContext): Promise<Result<RequestContext, AppError>> {
		throw new Error("not implemented: S2-5 SchemaGuard.check");
	}
}

export abstract class AuthorizationGuard implements RequestGuard {
	readonly name = "authorization";
	readonly order = 50;

	protected abstract allows(actor: Actor): boolean;

	async check(_ctx: RequestContext): Promise<Result<RequestContext, AppError>> {
		throw new Error("not implemented: S2-4 AuthorizationGuard.check");
	}
}

export class RequireLogin extends AuthorizationGuard {
	protected override allows(_actor: Actor): boolean {
		throw new Error("not implemented: S2-4 RequireLogin.allows");
	}
}

export class RequireAdmin extends AuthorizationGuard {
	protected override allows(_actor: Actor): boolean {
		throw new Error("not implemented: S2-4 RequireAdmin.allows");
	}
}
