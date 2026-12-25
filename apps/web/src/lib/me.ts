// GET /api/me 응답을 화면이 쓰는 모양으로 좁힌다. 계약: docs/design/03-api-contract.md, modules/identity get-me.

import type { ApiClient } from "./api.ts";

// api 의 타입에서 뽑는다 — api 가 바뀌면 여기가 컴파일되지 않는다.
type MeData = NonNullable<Awaited<ReturnType<ApiClient["me"]["get"]>>["data"]>;

export type Me = Readonly<Pick<MeData, "kind" | "displayName" | "isAdmin">>;

export type MeState =
	| { readonly status: "loading" }
	| { readonly status: "error" }
	| { readonly status: "ready"; readonly me: Me };

/** 계약 모양이 아니면 `undefined`(화면은 오류 상태). 여분 필드(userId·writeLocked)는 무시한다. */
export function parseMe(body: unknown): Me | undefined {
	if (typeof body !== "object" || body === null) return undefined;
	const { kind, displayName, isAdmin } = body as Record<string, unknown>;
	if (kind !== "anonymous" && kind !== "user") return undefined;
	if (typeof displayName !== "string") return undefined;
	if (typeof isAdmin !== "boolean") return undefined;
	return { kind, displayName, isAdmin };
}

/** 로그인 상태 조회 — 던지지 않는다. Eden 은 타입을 실행 때 검사하지 않으므로 `parseMe` 를 거친다. */
export async function loadMe(api: ApiClient): Promise<MeState> {
	try {
		const { data, error } = await api.me.get();
		if (error !== null) return { status: "error" };
		const me = parseMe(data);
		return me === undefined ? { status: "error" } : { status: "ready", me };
	} catch {
		// 본문을 JSON 으로 읽지 못하면 던질 수 있다.
		return { status: "error" };
	}
}

/** 로그아웃 — 성공했거나 이미 로그아웃된 상태(401)면 참. Idempotency-Key 는 면제다. */
export async function signOut(api: ApiClient): Promise<boolean> {
	try {
		// 빈 객체라도 넘겨야 JSON media type 이 실린다 — 없으면 api 가 400 을 준다.
		const { error, status } = await api.auth.logout.post({});
		return error === null || status === 401;
	} catch {
		return false;
	}
}

/** 로그인 시작 주소. returnTo 정화는 api 가 한다 — web 은 같은 출처 상대 경로만 넘긴다. */
export function loginHref(returnTo: string): string {
	return `/api/auth/github?returnTo=${encodeURIComponent(returnTo)}`;
}

/** `loginError` 쿼리 값을 안내 문구로. 값이 없으면 문구도 없다. */
export function loginErrorMessage(code: string | null): string | undefined {
	if (code === null) return undefined;
	if (code === "user_denied") return "GitHub 로그인을 취소했습니다.";
	return "로그인에 실패했습니다. 잠시 뒤 다시 시도해 주세요.";
}
