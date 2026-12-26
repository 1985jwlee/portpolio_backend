// 요청 가드 체인(S2-4·S2-5) — 03 §7.1 · F16 §3.2 · §4.2. 조립 코드라 모듈 구현(@pf/identity)을 임포트할 수 있다(B13).
// Origin·Session·RateLimit·Schema·RequireLogin·RequireAdmin 과 체인은 모두 구현이다. /api/me 만 SessionGuard 를 직접 부른다.
import {
	type Actor,
	type ActorFactory,
	type AdminPolicy,
	type IssueAnonymousSession,
	type IssuedSession,
	LoginRequiredError,
	RawSessionToken,
	type ResolveOutcome,
	type ResolveSession,
	type SessionId,
	type TouchSession,
} from "@pf/identity";
import {
	AppError,
	ForbiddenError,
	RateLimitedError,
	type RateLimiter,
	type RateRule,
	Result,
	UnauthenticatedError,
	ValidationError,
} from "@pf/kernel";
import type { Logger } from "@pf/observability";
// 값 임포트다 — 이 한 줄이 서버 프로세스의 계약 format(uuid·date-time) 등록을 일으킨다(TD-11 11-1). 지우면 Elysia 기본 검증기가 쓰인다.
import { isUuid } from "@pf/protocol";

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
	readonly #guards: readonly RequestGuard[];

	constructor(guards: readonly RequestGuard[]) {
		// 받은 배열을 바꾸지 않는다 — 호출자가 같은 배열을 다른 체인에 재사용할 수 있다. Array.prototype.sort 는 안정 정렬이다.
		this.#guards = [...guards].sort((a, b) => a.order - b.order);
	}

	async run(ctx: RequestContext): Promise<Result<RequestContext, AppError>> {
		let current = ctx;
		for (const guard of this.#guards) {
			const result = await guard.check(current);
			if (!result.ok) {
				return result;
			}
			current = result.value;
		}
		return Result.ok(current);
	}
}

const WRITE_METHODS: ReadonlySet<string> = new Set([
	"POST",
	"PUT",
	"PATCH",
	"DELETE",
]);

function isWrite(ctx: RequestContext): boolean {
	return WRITE_METHODS.has(ctx.request.method.toUpperCase());
}

export class OriginGuard implements RequestGuard {
	readonly name = "origin";
	readonly order = 10;
	readonly #publicOrigin: string;

	constructor(publicOrigin: string) {
		// 끝 슬래시·경로·기본 포트 차이를 없애 `URL.origin` 끼리 비교한다.
		this.#publicOrigin = new URL(publicOrigin).origin;
	}

	async check(ctx: RequestContext): Promise<Result<RequestContext, AppError>> {
		if (!isWrite(ctx)) {
			return Result.ok(ctx);
		}
		// Referer 는 Origin 이 없을 때만 쓴다 — Origin 이 있는데 틀리면 Referer 로 구제하지 않는다.
		const headers = ctx.request.headers;
		const claimed = headers.get("origin") ?? headers.get("referer");
		if (claimed !== null && originOf(claimed) === this.#publicOrigin) {
			return Result.ok(ctx);
		}
		// 헤더 값은 싣지 않는다(F16 §4.6).
		return Result.err(
			new ForbiddenError({
				code: "origin_mismatch",
				message: "요청 출처가 허용된 출처와 다르다",
			}),
		);
	}
}

// `Origin: null` 처럼 해석할 수 없는 값은 undefined.
function originOf(value: string): string | undefined {
	return URL.canParse(value) ? new URL(value).origin : undefined;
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

/** 한 경로의 속도 제한 — 규칙 이름이 키의 앞부분이고 창이 여러 개일 수 있다. */
export type RateLimitRule = {
	readonly name: string;
	readonly windows: readonly [RateRule, ...RateRule[]];
	/** `actor`(기본)는 행위자마다, `site` 는 모두가 한 버킷을 나눠 쓴다. */
	readonly scope?: "actor" | "site";
};

/** 거절한 `RateLimitedError.details` 에 싣는 보고서 — `onError` 가 헤더로 바꾼다. */
export type RateLimitReport = {
	readonly retryAfterSeconds: number;
	readonly limit: number;
	readonly remaining: number;
	readonly resetSeconds: number;
};

export function isRateLimitReport(value: unknown): value is RateLimitReport {
	if (typeof value !== "object" || value === null) {
		return false;
	}
	const fields = ["retryAfterSeconds", "limit", "remaining", "resetSeconds"];
	return fields.every((field) =>
		Number.isFinite((value as Record<string, unknown>)[field]),
	);
}

export class RateLimitGuard implements RequestGuard {
	readonly name = "rate-limit";
	readonly order = 30;
	readonly #limiter: RateLimiter;
	readonly #rule: RateLimitRule | undefined;

	readonly #onBlocked: (() => void) | undefined;

	constructor(
		limiter: RateLimiter,
		rule: RateLimitRule | undefined,
		onBlocked?: () => void,
	) {
		this.#limiter = limiter;
		this.#rule = rule;
		this.#onBlocked = onBlocked;
	}

	async check(ctx: RequestContext): Promise<Result<RequestContext, AppError>> {
		const rule = this.#rule;
		if (rule === undefined) {
			return Result.ok(ctx);
		}
		const key = `${rule.name}:${subjectOf(rule, ctx)}`;
		// limiter 장애는 어댑터가 허용으로 처리한다(ADR-024) — 여기서 예외를 잡지 않는다.
		const decision = await this.#limiter.hit(key, ...rule.windows);
		if (decision.allowed) {
			return Result.ok(ctx);
		}
		this.#onBlocked?.();
		const report: RateLimitReport = {
			retryAfterSeconds: Math.ceil(decision.retryAfterMs / 1000),
			limit: decision.limit,
			remaining: decision.remaining,
			resetSeconds: Math.ceil(decision.resetMs / 1000),
		};
		return Result.err(
			new RateLimitedError({
				message: "요청이 너무 많다",
				details: report,
			}),
		);
	}
}

// 키의 뒷부분 — 행위자는 세션 가드가 채운다. 없으면 체인 조립 오류다(쓰기 경로는 required 세션 뒤에 둔다).
function subjectOf(rule: RateLimitRule, ctx: RequestContext): string {
	if (rule.scope === "site") {
		return "site";
	}
	if (ctx.actor === undefined) {
		throw new Error("rate-limit 가드는 세션 가드 뒤에서만 쓴다");
	}
	return ctx.actor.actorKey.value;
}

export class SchemaGuard implements RequestGuard {
	readonly name = "schema";
	readonly order = 40;
	readonly #requireIdempotencyKey: boolean;

	constructor(requireIdempotencyKey: boolean) {
		this.#requireIdempotencyKey = requireIdempotencyKey;
	}

	async check(ctx: RequestContext): Promise<Result<RequestContext, AppError>> {
		if (!isWrite(ctx)) {
			return Result.ok(ctx);
		}
		const contentType = ctx.request.headers.get("content-type") ?? "";
		const mediaType = (contentType.split(";")[0] ?? "").trim().toLowerCase();
		if (mediaType !== "application/json") {
			return invalid("Content-Type 은 application/json 이어야 한다");
		}
		if (!this.#requireIdempotencyKey) {
			return Result.ok(ctx);
		}
		const key = ctx.request.headers.get("idempotency-key");
		if (key === null || !isUuid(key)) {
			return invalid("Idempotency-Key 는 UUID 여야 한다");
		}
		return Result.ok({ ...ctx, idempotencyKey: key });
	}
}

function invalid(message: string): Result<RequestContext, AppError> {
	return Result.err(new ValidationError({ message }));
}

export abstract class AuthorizationGuard implements RequestGuard {
	readonly name = "authorization";
	readonly order = 50;

	protected abstract allows(actor: Actor): boolean;

	async check(ctx: RequestContext): Promise<Result<RequestContext, AppError>> {
		// 행위자는 세션 가드가 채운다 — 없으면 체인 조립 오류다(RateLimitGuard 와 같은 처리).
		if (ctx.actor === undefined) {
			throw new Error("authorization 가드는 세션 가드 뒤에서만 쓴다");
		}
		if (this.allows(ctx.actor)) {
			return Result.ok(ctx);
		}
		// 익명은 로그인하면 풀리는 거절(401)이고, 로그인한 사용자는 권한 부족(403)이다.
		if (ctx.actor.kind === "anonymous") {
			return Result.err(new LoginRequiredError());
		}
		return Result.err(
			new ForbiddenError({ code: "forbidden", message: "권한이 없다" }),
		);
	}
}

export class RequireLogin extends AuthorizationGuard {
	protected override allows(actor: Actor): boolean {
		return actor.kind === "user";
	}
}

export class RequireAdmin extends AuthorizationGuard {
	protected override allows(actor: Actor): boolean {
		return actor.isAdmin;
	}
}
