// "이 키의 글이 저장됐는지 모른다"와 그 키를 보낸 신분을 여기 한 곳에서 계산한다. 훅은 결과를 담아 두기만 한다.
import { type EntryInput, type PostOutcome, SIGNED_OUT } from "./guestbook.ts";
import type { Intent } from "./intent-key.ts";
import type { Me } from "./me.ts";

/** 멱등 키의 범위(행위자)를 가르는 값. 내 정보를 읽지 못했으면 `undefined` 다. */
export function actorOf(me: Me | undefined): string | undefined {
	if (me === undefined) return undefined;
	// 익명은 id 가 없다. 표시 이름이 세션에서 나오므로 세션이 바뀌면 달라진다.
	return me.kind === "user"
		? `user:${me.userId ?? ""}`
		: `anonymous:${me.displayName}`;
}

/** 결과를 받은 뒤 같은 키로 다시 보낼 때 쓸 기록. */
export type Remembered = {
	readonly intent: Intent<EntryInput>;
	readonly mayBeSaved: boolean;
	/** 이 키를 마지막으로 보낸 신분. */
	readonly sentAs: string | undefined;
};

/** 이번 시도. `send` 가 거짓이면 보내지 않는다. */
export type Attempt = Remembered & { readonly send: boolean };

/**
 * 보내기 전의 판단. 저장됐을 수 있는 키는 처음 신분을 지키고, 지금도 그 신분일 때만 보낸다.
 * 신분이 다르면 서버가 앞선 요청의 재전송으로 알아보지 못해 글이 두 개가 된다.
 */
export function attemptFor(
	previous: Remembered | undefined,
	intent: Intent<EntryInput>,
	now: string | undefined,
): Attempt {
	if (previous?.intent !== intent || !previous.mayBeSaved) {
		return { intent, mayBeSaved: false, sentAs: now, send: true };
	}
	const { sentAs } = previous;
	return {
		intent,
		mayBeSaved: true,
		sentAs,
		send: sentAs !== undefined && sentAs === now,
	};
}

/** 보내지 않은 시도의 결과 — 화면은 다시 보내기를 거두고 목록 확인을 권한다. */
export const HELD_BACK: PostOutcome = {
	kind: "unknown",
	failure: { status: 401, code: SIGNED_OUT },
};

/**
 * 401 뒤 새로 받은 신분으로 다시 보낼 수 있으면 그 신분을 담은 시도를, 아니면 `undefined`.
 * 로그인해서 보낸 글은 같은 사용자일 때만 다시 보낸다 — 손님이나 다른 계정의 글이 되면 안 된다.
 */
export function afterRefresh(
	attempt: Attempt,
	now: string | undefined,
): Attempt | undefined {
	return attempt.sentAs?.startsWith("user:") && now !== attempt.sentAs
		? undefined
		: { ...attempt, sentAs: now };
}

/**
 * 결과를 받은 뒤 기억할 것. `undefined` 면 기억할 것이 없다(저장됐거나 키가 충돌했다).
 * 거절의 `mayBeSaved` 는 같은 키의 앞선 요청이 결과를 모른다는 뜻이라 지우지 않는다.
 */
export function rememberAfter(
	attempt: Attempt,
	outcome: PostOutcome,
): Remembered | undefined {
	const { intent, sentAs } = attempt;
	if (outcome.kind === "posted") return undefined;
	if (outcome.kind === "unknown") {
		return { intent, sentAs, mayBeSaved: true };
	}
	return outcome.failure.code === "idempotency_key_reuse"
		? undefined
		: { intent, sentAs, mayBeSaved: outcome.mayBeSaved };
}
