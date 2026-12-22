// GET /api/me 응답을 화면이 쓰는 모양으로 좁힌다. 계약: docs/design/03-api-contract.md, modules/identity get-me.

export type Me = {
	readonly kind: "anonymous" | "user";
	readonly displayName: string;
	readonly isAdmin: boolean;
};

/** 계약 모양이 아니면 `undefined`(화면은 오류 상태). 여분 필드(userId·writeLocked)는 무시한다. */
export function parseMe(body: unknown): Me | undefined {
	if (typeof body !== "object" || body === null) return undefined;
	const { kind, displayName, isAdmin } = body as Record<string, unknown>;
	if (kind !== "anonymous" && kind !== "user") return undefined;
	if (typeof displayName !== "string") return undefined;
	if (typeof isAdmin !== "boolean") return undefined;
	return { kind, displayName, isAdmin };
}

/** 로그인 시작 주소. returnTo 정화는 api 가 한다 — web 은 같은 출처 상대 경로만 넘긴다. */
export function loginHref(returnTo: string): string {
	return `/api/auth/github?returnTo=${encodeURIComponent(returnTo)}`;
}

/**
 * POST /api/auth/logout 요청 옵션. api 의 SchemaGuard 가 쓰기 요청에 JSON media type 을 요구한다
 * (헤더가 없으면 400). Idempotency-Key 는 로그아웃이 면제다. 본문은 api 가 읽지 않는다.
 */
export function logoutInit(): RequestInit {
	return {
		method: "POST",
		credentials: "same-origin",
		headers: { "content-type": "application/json" },
		body: "{}",
	};
}

/** `loginError` 쿼리 값을 안내 문구로. 값이 없으면 문구도 없다. */
export function loginErrorMessage(code: string | null): string | undefined {
	if (code === null) return undefined;
	if (code === "user_denied") return "GitHub 로그인을 취소했습니다.";
	return "로그인에 실패했습니다. 잠시 뒤 다시 시도해 주세요.";
}
