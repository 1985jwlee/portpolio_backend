import type { ApiClient } from "./api.ts";
import { type ApiFailure, failureOf, networkFailure } from "./api-failure.ts";
import { REQUEST_TIMEOUT_MS } from "./guestbook.ts";
import type { Intent } from "./intent-key.ts";

/** 표시 이름 저장 — 던지지 않는다. 마지막 저장이 이기므로 결과를 몰라도 입력을 잠그지 않는다. */
export async function updateDisplayName(
	api: ApiClient,
	intent: Intent<{ readonly displayName: string }>,
): Promise<
	{ readonly ok: true } | { readonly ok: false; readonly failure: ApiFailure }
> {
	try {
		const result = await api.me.profile.put(intent.input, {
			headers: { "idempotency-key": intent.key },
			fetch: { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
		});
		return result.error === null
			? { ok: true }
			: { ok: false, failure: failureOf(result) };
	} catch {
		return { ok: false, failure: networkFailure() };
	}
}
