// identity 조립과 라우트 처리기 — /api/me(S2-2)와 로그인·콜백·로그아웃·프로필(S2-3, 03 의 경로 그대로).
// 조립 코드라 @pf/identity 를 임포트할 수 있다(B13).
import type { TxContext, UnitOfWork } from "@pf/db";
import {
	type Actor,
	ActorFactory,
	AdminPolicy,
	AnonymousNamePolicy,
	BeginGithubLogin,
	CompleteGithubLogin,
	type CookieSpec,
	DisplayNamePolicy,
	GetMe,
	type GithubClient,
	GithubId,
	type IdentityIdempotencyStore,
	IssueAnonymousSession,
	Logout,
	type MeView,
	PkceService,
	ResolveSession,
	ReturnToSanitizer,
	type SessionLookup,
	SessionPolicy,
	type SessionRepository,
	TouchSession,
	UpdateProfile,
	type UserRepository,
} from "@pf/identity";
import { NodeTokenGenerator } from "@pf/identity/adapter/crypto/node-token-generator";
import { HmacOAuthStateCodec } from "@pf/identity/adapter/crypto/oauth-state-codec";
import { Sha256TokenHasher } from "@pf/identity/adapter/crypto/sha256-token-hasher";
import { EXIT_CODES, ExitCodeError } from "@pf/infra";
import {
	type AuditWriter,
	type Clock,
	Idempotent,
	type IdGenerator,
	type RateLimiter,
} from "@pf/kernel";
import { Elysia, t } from "elysia";
import type { ApiConfig } from "../config.ts";
import {
	GuardChain,
	type GuardLog,
	OriginGuard,
	RateLimitGuard,
	type RateLimitRule,
	type RequestContext,
	RequireLogin,
	SchemaGuard,
	SessionGuard,
	type SessionGuardDeps,
} from "./guards.ts";

const HOST_PREFIX = "__Host-";

// 콜백이 GitHub 호출에 쓰는 마감(ms). 출처: 설계 18 "api 요청 마감 8s(제안) — 핸들러 제한 10s 안쪽"
// (docs/design/18-hot-cache-and-surge-control.md:553), 설계 17 "핸들러 제한 10초"(docs/design/features/17-ops-observability.md:1079),
// 이 호스트 실측 "Bun.serve 기본 idle 10초(Bun 1.5.0)". 값은 리뷰·설계의 제안이지 사용자가 정한 수치가 아니다.
const GITHUB_CALLBACK_DEADLINE_MS = 8_000;

// 프로필 쓰기의 행위자별 한도 — 6건/분, 연속 3건. 출처: docs/design/03 §1.1 의 write.profile 초기값이고 확정은 S6-4 다.
const WRITE_PROFILE_LIMIT: RateLimitRule = {
	name: "write.profile",
	windows: [{ capacity: 3, refillPerSecond: 0.1 }],
};

export type CookieAttributes = {
	readonly secure: boolean;
	readonly path: string;
};

export type IdentitySettings = {
	readonly policy: SessionPolicy;
	readonly admin: AdminPolicy;
	readonly cookieName: string;
	readonly sessionCookie: CookieAttributes;
	readonly oauthCookieName: string;
	readonly oauthCookie: CookieAttributes;
	readonly github: {
		readonly clientId: string;
		readonly redirectUri: string;
	};
	readonly oauthStateSecret: Uint8Array;
	readonly publicOrigin: string;
};

type ProfileBody = { readonly displayName: string };

/** 응답에 싣는 쓰기 잠금 상태 — 던지지 않는다(D16). */
export type WriteLockStatus = () => Promise<{
	readonly writeLocked: boolean;
	readonly writeLockReason?: string;
}>;

type MeResponse = MeView & {
	readonly writeLocked: boolean;
	readonly writeLockReason?: string;
};

export type IdentityRouteDeps = {
	readonly getMe: GetMe;
	readonly sessionGuard: SessionGuard;
	readonly sessionCookie: CookieAttributes;
	readonly oauthCookie: CookieAttributes;
	readonly oauthCookieName: string;
	readonly writeLockStatus: WriteLockStatus;
	readonly beginLogin: BeginGithubLogin;
	readonly completeLogin: CompleteGithubLogin;
	readonly logout: Logout;
	readonly profile: Idempotent<TxContext, Actor, ProfileBody, MeView>;
	/** 경로별 가드 체인 — 순서는 `order` 가 정한다. */
	readonly chains: {
		readonly callback: GuardChain;
		readonly logout: GuardChain;
		readonly profile: GuardChain;
	};
};

export type IdentityComposition = {
	readonly guard: SessionGuardDeps;
	readonly routes: IdentityRouteDeps;
};

/** 관리자 허용목록(숫자 GitHub ID)을 AdminPolicy 로 바꾼다 — 비었거나 양의 정수가 아닌 값이 있으면 78. 메시지에 값은 싣지 않는다. */
function adminPolicyOf(ids: readonly number[]): AdminPolicy {
	const message =
		"설정 ADMIN_GITHUB_IDS 는 양의 정수(GitHub 숫자 ID)만 담고 비어 있으면 안 된다";
	if (ids.length === 0) {
		throw new ExitCodeError(EXIT_CODES.CONFIG, message);
	}
	const values = new Set<bigint>();
	for (const id of ids) {
		// BigInt 는 소수·비안전 정수에서 RangeError 를 던지므로 먼저 걸러 종료 코드를 78 로 지킨다.
		if (!Number.isSafeInteger(id)) {
			throw new ExitCodeError(EXIT_CODES.CONFIG, message);
		}
		const githubId = GithubId.from(BigInt(id));
		if (!githubId.ok) {
			throw new ExitCodeError(EXIT_CODES.CONFIG, message, {
				cause: githubId.error,
			});
		}
		// AdminPolicy.isAdmin 은 githubId.value(bigint)로 조회한다.
		values.add(githubId.value.value);
	}
	return new AdminPolicy(values);
}

/** 설정을 검증한다 — 잘못이면 종료 코드 78 로 기동을 멈춘다(DB 보다 먼저라 DB 없이 시험된다). 메시지에는 키 이름만 싣고 값은 싣지 않는다. */
export function identitySettings(
	config: Pick<
		ApiConfig,
		| "SESSION_TTL_DAYS"
		| "SESSION_COOKIE_NAME"
		| "COOKIE_SECURE"
		| "PUBLIC_ORIGIN"
		| "GITHUB_CLIENT_ID"
		| "GITHUB_REDIRECT_URI"
		| "OAUTH_STATE_SECRET"
		| "ADMIN_GITHUB_IDS"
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
	// 직접 작성(H): 불투명 오리진("null")끼리 같다고 보는 결함을 막는다 (TD-15 15-1)
	// 모든 접근은 PUBLIC_ORIGIN 한 출처로 들어온다 — 호스트가 다르면 상태 쿠키가 콜백에 실리지 않고, 포트 스킴이 달라도 프록시 Origin 검사와 어긋난다.
	const callbackOrigin = new URL(config.GITHUB_REDIRECT_URI).origin;
	const publicOrigin = new URL(config.PUBLIC_ORIGIN).origin;
	if (callbackOrigin === "null" || callbackOrigin !== publicOrigin) {
		throw new ExitCodeError(
			EXIT_CODES.CONFIG,
			"설정 GITHUB_REDIRECT_URI 의 오리진이 PUBLIC_ORIGIN 과 같아야 한다 — 단일 오리진 설계라 콜백도 같은 오리진이어야 한다",
		);
	}
	// 직접 작성 끝
	const admin = adminPolicyOf(config.ADMIN_GITHUB_IDS);
	return {
		policy: policy.value,
		admin,
		cookieName: config.SESSION_COOKIE_NAME,
		sessionCookie: { secure: config.COOKIE_SECURE, path: "/" },
		// 단순화(S3): 접두는 Secure 여부만 따른다. 상태 쿠키는 인증 경로에만 실려 Path 를 좁힌다.
		oauthCookieName: config.COOKIE_SECURE ? "__Secure-oauth" : "oauth",
		oauthCookie: { secure: config.COOKIE_SECURE, path: "/api/auth" },
		github: {
			clientId: config.GITHUB_CLIENT_ID,
			redirectUri: config.GITHUB_REDIRECT_URI,
		},
		oauthStateSecret: new TextEncoder().encode(
			config.OAUTH_STATE_SECRET.reveal(),
		),
		publicOrigin: config.PUBLIC_ORIGIN,
	};
}

/** usecase·가드를 짓는다. 어댑터 중 순수 계산인 해시·토큰 생성은 여기서 만들고, 저장소·UoW 는 포트 묶음에서 받는다. */
export function composeIdentity(input: {
	readonly settings: IdentitySettings;
	readonly uow: UnitOfWork;
	readonly sessions: SessionRepository & SessionLookup;
	readonly users: UserRepository;
	readonly idempotency: IdentityIdempotencyStore;
	readonly github: GithubClient;
	readonly audit: AuditWriter<TxContext>;
	readonly limiter: RateLimiter;
	readonly clock: Clock;
	readonly ids: IdGenerator;
	readonly log: GuardLog;
	readonly writeLockStatus: WriteLockStatus;
}): IdentityComposition {
	const { settings, uow, sessions, users, clock, ids, log } = input;
	const { policy, cookieName, oauthCookieName } = settings;
	const tokenHasher = new Sha256TokenHasher();
	const tokenGenerator = new NodeTokenGenerator();
	const codec = new HmacOAuthStateCodec(settings.oauthStateSecret);
	const sanitizer = new ReturnToSanitizer();
	const updateProfile = new UpdateProfile({ users });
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
			tokenGenerator,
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
		admin: settings.admin,
		log,
	};
	const origin = new OriginGuard(settings.publicOrigin);
	return {
		guard,
		routes: {
			getMe: new GetMe({ anonymousNames: new AnonymousNamePolicy() }),
			sessionGuard: new SessionGuard(guard, "issue"),
			sessionCookie: settings.sessionCookie,
			oauthCookie: settings.oauthCookie,
			oauthCookieName,
			writeLockStatus: input.writeLockStatus,
			beginLogin: new BeginGithubLogin({
				codec,
				pkce: new PkceService(),
				sanitizer,
				tokens: tokenGenerator,
				clock,
				github: settings.github,
				oauthCookieName,
			}),
			completeLogin: new CompleteGithubLogin({
				uow,
				codec,
				github: input.github,
				users,
				sessions,
				tokens: tokenGenerator,
				hasher: tokenHasher,
				policy,
				displayNames: new DisplayNamePolicy(),
				sanitizer,
				audit: input.audit,
				ids,
				clock,
				cookieNames: { session: cookieName, oauth: oauthCookieName },
				githubDeadlineMs: GITHUB_CALLBACK_DEADLINE_MS,
			}),
			logout: new Logout({ uow, sessions, audit: input.audit, cookieName }),
			profile: new Idempotent<TxContext, Actor, ProfileBody, MeView>({
				name: "identity.update_profile",
				runner: uow,
				store: input.idempotency,
				body: (tx, ctx, body) => updateProfile.executeIn(tx, ctx, body),
				// 저장본의 `writeLocked` 는 자리만 잡는다 — 응답할 때 지금 값으로 덮는다(D10).
				encode: (me) => ({
					status: 200,
					body: {
						me: { ...me, writeLocked: false },
					} satisfies ProfileResponse,
				}),
			}),
			chains: {
				// 콜백은 현재 세션(있으면)을 행위자로 넘겨 로그인 때 만료시키게 한다 — Origin 은 GET 이라 걸지 않는다.
				callback: new GuardChain([new SessionGuard(guard, "optional")]),
				logout: new GuardChain([
					origin,
					new SessionGuard(guard, "optional"),
					new SchemaGuard(false),
				]),
				profile: new GuardChain([
					origin,
					new SessionGuard(guard, "required"),
					new RateLimitGuard(input.limiter, WRITE_PROFILE_LIMIT),
					new SchemaGuard(true),
					new RequireLogin(),
				]),
			},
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

/** 값을 반환하는 처리기가 헤더·상태를 싣는 자리 — Elysia `set` 중 필요한 부분. */
export type ResponseSink = {
	status?: number | string;
	headers: Record<string, string | number | string[]>;
};

// 값을 반환하면 Elysia 가 `content-type` 에 charset 을 붙인다 — 계약 값을 그대로 지키려면 명시해야 한다.
export function setJsonHeaders(set: ResponseSink): void {
	set.headers["content-type"] = "application/json";
	set.headers["cache-control"] = "no-store";
}

type ProfileResponse = {
	readonly me: MeResponse;
};

// GET /api/me
export async function handleGetMe(
	ctx: RequestContext,
	deps: IdentityRouteDeps,
	set: ResponseSink,
): Promise<MeResponse> {
	if (ctx.actor === undefined) {
		// 가드가 `issue` 모드면 행위자가 항상 채워진다 — 비어 있으면 연결을 잘못한 프로그래머 오류다.
		throw new Error("/api/me 에 행위자 없이 도달했다");
	}
	const me = await deps.getMe.execute(ctx.actor);
	if (!me.ok) {
		throw me.error;
	}
	setJsonHeaders(set);
	if (ctx.setCookie !== undefined) {
		// 토큰 원문은 직렬화하는 이 식에서만 꺼낸다.
		set.headers["set-cookie"] = setCookieHeader(
			{
				name: ctx.setCookie.name,
				value: ctx.setCookie.value.reveal(),
				maxAgeSeconds: ctx.setCookie.maxAgeSeconds,
			},
			deps.sessionCookie,
		);
	}
	return { ...me.value, ...(await deps.writeLockStatus()) };
}

// 처리기 공통 — 체인에 넣을 빈 컨텍스트.
export function bareContext(
	request: Request,
	route: string,
	traceId: string,
): RequestContext {
	return {
		request,
		route,
		traceId,
		actor: undefined,
		idempotencyKey: undefined,
		setCookie: undefined,
	};
}

/** 체인을 돌려 통과한 컨텍스트를 돌려준다 — 거절이면 던진다(onError 가 응답으로 바꾼다). */
export async function passChain(
	chain: GuardChain,
	context: RequestContext,
): Promise<RequestContext> {
	const checked = await chain.run(context);
	if (!checked.ok) {
		throw checked.error;
	}
	return checked.value;
}

// GET /api/auth/github — 쿼리의 returnTo 는 정화기가 나쁜 값을 `/` 로 바꾸므로 스키마로 거절하지 않는다.
export async function handleBeginGithubLogin(
	ctx: RequestContext,
	deps: IdentityRouteDeps,
): Promise<Response> {
	const returnTo =
		new URL(ctx.request.url).searchParams.get("returnTo") ?? undefined;
	const begun = await deps.beginLogin.execute(undefined, { returnTo });
	if (!begun.ok) {
		throw begun.error;
	}
	const headers = new Headers({
		Location: begun.value.location,
		"Cache-Control": "no-store",
	});
	headers.append(
		"Set-Cookie",
		setCookieHeader(begun.value.cookie, deps.oauthCookie),
	);
	return new Response(null, { status: 302, headers });
}

// GET /api/auth/github/callback — 사용자 거부만 302 이고 나머지 실패는 던진다(400·502·503).
export async function handleGithubCallback(
	ctx: RequestContext,
	deps: IdentityRouteDeps,
): Promise<Response> {
	const query = new URL(ctx.request.url).searchParams;
	const stateCookie = new Bun.CookieMap(
		ctx.request.headers.get("cookie") ?? "",
	).get(deps.oauthCookieName);
	const done = await deps.completeLogin.execute(ctx.actor, {
		code: query.get("code") ?? undefined,
		state: query.get("state") ?? undefined,
		error: query.get("error") ?? undefined,
		stateCookie: stateCookie ?? undefined,
		traceId: ctx.traceId,
	});
	if (!done.ok) {
		throw done.error;
	}
	const result = done.value;
	const headers = new Headers({
		Location: result.redirectTo,
		"Cache-Control": "no-store",
	});
	// 세션 쿠키는 이 응답이 스스로 정한다 — 가드의 갱신 쿠키(ctx.setCookie)는 싣지 않는다(같은 이름 두 줄 금지, RFC 6265 §4.1.1).
	if (result.kind === "signed_in") {
		headers.append(
			"Set-Cookie",
			setCookieHeader(result.sessionCookie, deps.sessionCookie),
		);
	}
	headers.append(
		"Set-Cookie",
		setCookieHeader(result.clearOauthCookie, deps.oauthCookie),
	);
	return new Response(null, { status: 302, headers });
}

// POST /api/auth/logout — 본문을 읽지 않는다.
export async function handleLogout(
	ctx: RequestContext,
	deps: IdentityRouteDeps,
	set: ResponseSink,
): Promise<Record<string, never>> {
	const done = await deps.logout.execute(ctx.actor, { traceId: ctx.traceId });
	if (!done.ok) {
		throw done.error;
	}
	setJsonHeaders(set);
	// 세션 쿠키 이름의 줄은 이것 하나다 — 가드의 갱신 쿠키(ctx.setCookie)는 싣지 않는다.
	set.headers["set-cookie"] = setCookieHeader(
		done.value.clearCookie,
		deps.sessionCookie,
	);
	return {};
}

// 키를 재귀 정렬한 JSON — 같은 본문이면 키 순서와 무관하게 같은 문자열이다.
export function canonicalJson(value: unknown): string {
	if (Array.isArray(value)) {
		return `[${value.map(canonicalJson).join(",")}]`;
	}
	if (typeof value === "object" && value !== null) {
		const entries = Object.entries(value)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
			.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
		return `{${entries.join(",")}}`;
	}
	return JSON.stringify(value);
}

function profileRequestHash(body: ProfileBody): string {
	return Bun.CryptoHasher.hash(
		"sha256",
		`PUT /api/me/profile\n${canonicalJson(body)}`,
		"hex",
	);
}

// PUT /api/me/profile
export async function handleUpdateProfile(
	ctx: RequestContext,
	deps: IdentityRouteDeps,
	set: ResponseSink,
	body: ProfileBody,
): Promise<ProfileResponse> {
	// 체인이 required 세션과 Idempotency-Key 를 보장한다 — 비어 있으면 연결을 잘못한 프로그래머 오류다.
	if (ctx.actor === undefined || ctx.idempotencyKey === undefined) {
		throw new Error("/api/me/profile 에 행위자나 멱등 키 없이 도달했다");
	}
	const outcome = await deps.profile.handle(ctx.actor, body, {
		actorKey: ctx.actor.actorKey.value,
		key: ctx.idempotencyKey,
		requestHash: profileRequestHash(body),
	});
	if (!outcome.ok) {
		throw outcome.error;
	}
	const { response, replayed } = outcome.value;
	setJsonHeaders(set);
	if (replayed) {
		set.headers["idempotency-replayed"] = "true";
	}
	if (ctx.setCookie !== undefined) {
		// 이 경로는 다른 세션 쿠키를 내지 않으므로 가드의 갱신 쿠키가 유일한 줄이다.
		set.headers["set-cookie"] = setCookieHeader(
			{
				name: ctx.setCookie.name,
				value: ctx.setCookie.value.reveal(),
				maxAgeSeconds: ctx.setCookie.maxAgeSeconds,
			},
			deps.sessionCookie,
		);
	}
	set.status = response.status;
	// 저장소를 거치면 `Record<string, unknown>` 이 된다 — 모양은 위 `encode` 의 `satisfies` 가 묶는다.
	const stored = response.body as ProfileResponse;
	return { me: { ...stored.me, ...(await deps.writeLockStatus()) } };
}

/** 오류는 던진다 — AppError → HTTP 매핑은 createApiApp 의 onError 한 곳이 한다. */
export function createIdentityRoutes(
	getDeps: () => IdentityRouteDeps,
	traceId: () => string,
) {
	return (
		new Elysia()
			.get("/api/me", async ({ request, set }) => {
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
				return handleGetMe(checked.value, deps, set);
			})
			.get("/api/auth/github", async ({ request }) =>
				handleBeginGithubLogin(
					bareContext(request, "/api/auth/github", traceId()),
					getDeps(),
				),
			)
			.get("/api/auth/github/callback", async ({ request }) => {
				const deps = getDeps();
				const route = "/api/auth/github/callback";
				const ctx = await passChain(
					deps.chains.callback,
					bareContext(request, route, traceId()),
				);
				return handleGithubCallback(ctx, deps);
			})
			// 핸들러가 body 를 참조하지 않아야 Elysia 가 본문을 파싱하지 않는다 — 빈 본문도 통과한다.
			.post("/api/auth/logout", async ({ request, set }) => {
				const deps = getDeps();
				const ctx = await passChain(
					deps.chains.logout,
					bareContext(request, "/api/auth/logout", traceId()),
				);
				return handleLogout(ctx, deps, set);
			})
			.put(
				"/api/me/profile",
				async ({ request, body, set }) => {
					const deps = getDeps();
					const ctx = await passChain(
						deps.chains.profile,
						bareContext(request, "/api/me/profile", traceId()),
					);
					return handleUpdateProfile(ctx, deps, set, body);
				},
				// 스키마 위반은 onError 가 400 으로 바꾼다.
				{ body: t.Object({ displayName: t.String() }) },
			)
	);
}
