// identity 조립과 라우트 처리기 — /api/me 는 S2-2 가 구현·연결했고 S2-3 처리기(03 의 경로 그대로)는 스켈레톤이다.
// 조립 코드라 @pf/identity 를 임포트할 수 있다(B13).
import type { UnitOfWork } from "@pf/db";
import {
	ActorFactory,
	AdminPolicy,
	AnonymousNamePolicy,
	type CookieSpec,
	GetMe,
	IssueAnonymousSession,
	ResolveSession,
	type SessionLookup,
	SessionPolicy,
	type SessionRepository,
	TouchSession,
} from "@pf/identity";
import { NodeTokenGenerator } from "@pf/identity/adapter/crypto/node-token-generator";
import { Sha256TokenHasher } from "@pf/identity/adapter/crypto/sha256-token-hasher";
import { EXIT_CODES, ExitCodeError } from "@pf/infra";
import type { Clock, IdGenerator } from "@pf/kernel";
import { Elysia } from "elysia";
import type { ApiConfig } from "../config.ts";
import {
	type GuardLog,
	type RequestContext,
	SessionGuard,
	type SessionGuardDeps,
} from "./guards.ts";

const HOST_PREFIX = "__Host-";

export type CookieAttributes = {
	readonly secure: boolean;
	readonly path: string;
};

export type IdentitySettings = {
	readonly policy: SessionPolicy;
	readonly cookieName: string;
	readonly sessionCookie: CookieAttributes;
};

export type IdentityRouteDeps = {
	readonly getMe: GetMe;
	readonly sessionGuard: SessionGuard;
	readonly sessionCookie: CookieAttributes;
};

export type IdentityComposition = {
	readonly guard: SessionGuardDeps;
	readonly routes: IdentityRouteDeps;
};

/** 설정을 검증한다 — 잘못이면 종료 코드 78 로 기동을 멈춘다(DB 보다 먼저라 DB 없이 시험된다). 메시지에는 키 이름만 싣고 값은 싣지 않는다. */
export function identitySettings(
	config: Pick<
		ApiConfig,
		"SESSION_TTL_DAYS" | "SESSION_COOKIE_NAME" | "COOKIE_SECURE"
	>,
): IdentitySettings {
	const policy = SessionPolicy.create(config.SESSION_TTL_DAYS);
	if (!policy.ok) {
		throw new ExitCodeError(
			EXIT_CODES.CONFIG,
			"설정 SESSION_TTL_DAYS 는 1 이상의 정수여야 한다",
			{ cause: policy.error },
		);
	}
	// __Host- 접두 쿠키는 Secure 가 없으면 브라우저가 거부해 요청마다 새 세션 행이 생긴다.
	if (
		config.SESSION_COOKIE_NAME.startsWith(HOST_PREFIX) &&
		!config.COOKIE_SECURE
	) {
		throw new ExitCodeError(
			EXIT_CODES.CONFIG,
			"설정 SESSION_COOKIE_NAME 이 __Host- 로 시작하면 COOKIE_SECURE 가 참이어야 한다",
		);
	}
	return {
		policy: policy.value,
		cookieName: config.SESSION_COOKIE_NAME,
		sessionCookie: { secure: config.COOKIE_SECURE, path: "/" },
	};
}

/** usecase·가드를 짓는다. 어댑터 중 순수 계산인 해시·토큰 생성은 여기서 만들고, 저장소·UoW 는 포트 묶음에서 받는다. */
export function composeIdentity(input: {
	readonly settings: IdentitySettings;
	readonly uow: UnitOfWork;
	readonly sessions: SessionRepository & SessionLookup;
	readonly clock: Clock;
	readonly ids: IdGenerator;
	readonly log: GuardLog;
}): IdentityComposition {
	const { settings, uow, sessions, clock, ids, log } = input;
	const { policy, cookieName } = settings;
	const tokenHasher = new Sha256TokenHasher();
	const guard: SessionGuardDeps = {
		resolve: new ResolveSession({
			lookup: sessions,
			tokenHasher,
			policy,
			clock,
		}),
		issue: new IssueAnonymousSession({
			uow,
			repository: sessions,
			tokenGenerator: new NodeTokenGenerator(),
			tokenHasher,
			policy,
			clock,
			idGenerator: ids,
			cookieName,
		}),
		touch: new TouchSession({ uow, repository: sessions, policy, clock }),
		cookieName,
		cookieMaxAgeSeconds: policy.cookieMaxAgeSeconds,
		actorFactory: new ActorFactory(),
		// 로그인 경로(S2-3)가 없어 관리자 세션이 생길 수 없다 — 빈 집합이 fail-closed 다. S2-4 가 채운다.
		admin: new AdminPolicy(new Set()),
		log,
	};
	return {
		guard,
		routes: {
			getMe: new GetMe({ anonymousNames: new AnonymousNamePolicy() }),
			sessionGuard: new SessionGuard(guard, "issue"),
			sessionCookie: settings.sessionCookie,
		},
	};
}

/** Set-Cookie 한 줄 — 속성 순서가 고정이고 Domain 은 넣지 않는다. 발급과 갱신이 이 함수 하나를 쓴다. */
export function setCookieHeader(
	spec: CookieSpec,
	attributes: CookieAttributes,
): string {
	const line = `${spec.name}=${spec.value}; Path=${attributes.path}; Max-Age=${spec.maxAgeSeconds}; HttpOnly; SameSite=Lax`;
	return attributes.secure ? `${line}; Secure` : line;
}

// GET /api/me
export async function handleGetMe(
	ctx: RequestContext,
	deps: IdentityRouteDeps,
): Promise<Response> {
	if (ctx.actor === undefined) {
		// 가드가 `issue` 모드면 행위자가 항상 채워진다 — 비어 있으면 연결을 잘못한 프로그래머 오류다.
		throw new Error("/api/me 에 행위자 없이 도달했다");
	}
	const me = await deps.getMe.execute(ctx.actor);
	if (!me.ok) {
		throw me.error;
	}
	const headers = new Headers({
		"Content-Type": "application/json",
		"Cache-Control": "no-store",
	});
	if (ctx.setCookie !== undefined) {
		// 토큰 원문은 직렬화하는 이 식에서만 꺼낸다.
		headers.set(
			"Set-Cookie",
			setCookieHeader(
				{
					name: ctx.setCookie.name,
					value: ctx.setCookie.value.reveal(),
					maxAgeSeconds: ctx.setCookie.maxAgeSeconds,
				},
				deps.sessionCookie,
			),
		);
	}
	// 쓰기 잠금은 S3 가 `GetWriteLockState` 로 채울 때까지 거짓으로 고정한다(TD-10 10-9).
	return new Response(JSON.stringify({ ...me.value, writeLocked: false }), {
		status: 200,
		headers,
	});
}

// GET /api/auth/github
export async function handleBeginGithubLogin(
	_ctx: RequestContext,
	_deps: IdentityRouteDeps,
): Promise<Response> {
	throw new Error("not implemented: S2-3 handleBeginGithubLogin");
}

// GET /api/auth/github/callback
export async function handleGithubCallback(
	_ctx: RequestContext,
	_deps: IdentityRouteDeps,
): Promise<Response> {
	throw new Error("not implemented: S2-3 handleGithubCallback");
}

// POST /api/auth/logout
export async function handleLogout(
	_ctx: RequestContext,
	_deps: IdentityRouteDeps,
): Promise<Response> {
	throw new Error("not implemented: S2-3 handleLogout");
}

// PUT /api/me/profile
export async function handleUpdateProfile(
	_ctx: RequestContext,
	_deps: IdentityRouteDeps,
): Promise<Response> {
	throw new Error("not implemented: S2-3 handleUpdateProfile");
}

/** 오류는 던진다 — AppError → HTTP 매핑은 createApiApp 의 onError 한 곳이 한다. */
export function createIdentityRoutes(
	getDeps: () => IdentityRouteDeps,
	traceId: () => string,
) {
	return new Elysia().get("/api/me", async ({ request }) => {
		const deps = getDeps();
		const checked = await deps.sessionGuard.check({
			request,
			route: "/api/me",
			traceId: traceId(),
			actor: undefined,
			idempotencyKey: undefined,
			setCookie: undefined,
		});
		if (!checked.ok) {
			throw checked.error;
		}
		return handleGetMe(checked.value, deps);
	});
}
