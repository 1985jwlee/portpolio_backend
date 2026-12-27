// GET /api/me 응답을 화면이 쓰는 모양으로 좁힌다. 계약: docs/design/03-api-contract.md, modules/identity get-me.

import type { ApiClient } from "./api.ts";
import { ApiRequestError, failureOf, networkFailure } from "./api-failure.ts";

// api 의 타입에서 뽑는다 — api 가 바뀌면 여기가 컴파일되지 않는다.
type MeData = NonNullable<Awaited<ReturnType<ApiClient["me"]["get"]>>["data"]>;

export type Me = Readonly<
	Pick<MeData, "kind" | "displayName" | "isAdmin" | "writeLocked">
> & { readonly userId?: string; readonly writeLockReason?: string };

export type MeState =
	| { readonly status: "loading" }
	| { readonly status: "error" }
	| { readonly status: "ready"; readonly me: Me };

export const ME_QUERY_KEY = ["me"] as const;

/** 계약 모양이 아니면 `undefined`(화면은 오류 상태). 모르는 필드는 버린다. */
export function parseMe(body: unknown): Me | undefined {
	if (typeof body !== "object" || body === null) return undefined;
	const { kind, userId, displayName, isAdmin, writeLocked, writeLockReason } =
		body as Record<string, unknown>;
	if (kind !== "anonymous" && kind !== "user") return undefined;
	if (typeof displayName !== "string") return undefined;
	if (typeof isAdmin !== "boolean") return undefined;
	if (typeof writeLocked !== "boolean") return undefined;
	return {
		kind,
		displayName,
		isAdmin,
		writeLocked,
		...(typeof userId === "string" && { userId }),
		...(typeof writeLockReason === "string" && { writeLockReason }),
	};
}

/** 내 정보 조회 — 실패와 계약 밖 응답은 `ApiRequestError` 를 던진다. Eden 은 타입을 실행 때 검사하지 않는다. */
export async function fetchMe(api: ApiClient): Promise<Me> {
	let result: Awaited<ReturnType<ApiClient["me"]["get"]>>;
	try {
		result = await api.me.get();
	} catch {
		throw new ApiRequestError(networkFailure());
	}
	const me = result.error === null ? parseMe(result.data) : undefined;
	if (me === undefined) {
		throw new ApiRequestError(failureOf(result));
	}
	return me;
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

/** `loginError` 쿼리 값을 `auth` 문구 키로. 값이 없으면 키도 없다. */
export function loginErrorKey(
	code: string | null,
): "loginCancelled" | "loginFailed" | undefined {
	if (code === null) return undefined;
	return code === "user_denied" ? "loginCancelled" : "loginFailed";
}
