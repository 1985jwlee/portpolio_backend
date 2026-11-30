// identity 라우트 처리기(S2-2·S2-3) — 03 의 경로 그대로. 조립 코드라 @pf/identity 를 임포트할 수 있다(B13).
// 스켈레톤: 처리기 본문은 아직 없고 createApiApp 에는 연결하지 않았다.
import type {
	BeginGithubLogin,
	CompleteGithubLogin,
	CookieSpec,
	GetMe,
	IssueAnonymousSession,
	Logout,
	UpdateProfile,
} from "@pf/identity";
import type { Elysia } from "elysia";
import type { RequestContext } from "./guards.ts";

export type CookieAttributes = {
	readonly secure: boolean;
	readonly path: string;
};

export type IdentityRouteDeps = {
	readonly getMe: GetMe;
	readonly issue: IssueAnonymousSession;
	readonly begin: BeginGithubLogin;
	readonly complete: CompleteGithubLogin;
	readonly logout: Logout;
	readonly updateProfile: UpdateProfile;
	readonly sessionCookie: CookieAttributes;
	readonly oauthCookie: CookieAttributes;
};

export function setCookieHeader(
	_spec: CookieSpec,
	_attributes: CookieAttributes,
): string {
	throw new Error("not implemented: S2-2 setCookieHeader");
}

// GET /api/me
export async function handleGetMe(
	_ctx: RequestContext,
	_deps: IdentityRouteDeps,
): Promise<Response> {
	throw new Error("not implemented: S2-2 handleGetMe");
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

export function createIdentityRoutes(_deps: IdentityRouteDeps): Elysia {
	throw new Error("not implemented: S2-3 createIdentityRoutes");
}
