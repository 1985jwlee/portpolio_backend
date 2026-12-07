// 요청 가드 체인(S2-4·S2-5) — 03 §7.1 · F16 §3.2 · §4.2. 조립 코드라 모듈 구현(@pf/identity)을 임포트할 수 있다(B13).
// 스켈레톤: 가드의 name·order 만 값이고 check 본문은 아직 없다. createApiApp 에는 연결하지 않았다.
import type {
	Actor,
	IssueAnonymousSession,
	ResolveSession,
	TouchSession,
} from "@pf/identity";
import type { AppError, RateLimiter, RateRule, Result } from "@pf/kernel";

export type RequestContext = {
	readonly request: Request;
	readonly route: string;
	readonly traceId: string;
	readonly actor: Actor | undefined;
	readonly idempotencyKey: string | undefined;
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

export type SessionGuardDeps = {
	readonly resolve: ResolveSession;
	readonly issue: IssueAnonymousSession;
	readonly touch: TouchSession;
	readonly cookieName: string;
};

export class SessionGuard implements RequestGuard {
	readonly name = "session";
	readonly order = 20;
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #deps: SessionGuardDeps;
	// biome-ignore lint/correctness/noUnusedPrivateClassMembers: 스켈레톤 — 본문을 구현하는 행이 이 필드를 쓴다(구현되면 이 주석을 지운다)
	readonly #mode: SessionMode;

	constructor(deps: SessionGuardDeps, mode: SessionMode) {
		this.#deps = deps;
		this.#mode = mode;
	}

	async check(_ctx: RequestContext): Promise<Result<RequestContext, AppError>> {
		throw new Error("not implemented: S2-2 SessionGuard.check");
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
