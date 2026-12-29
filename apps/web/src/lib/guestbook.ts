// 방명록의 조회·작성 판단. 화면 상태는 훅이 갖고 여기에는 React 가 없다. 계약: docs/design/03-api-contract.md §4.1.
import {
	ENTRY_BODY_MAX_CHARS,
	ENTRY_BODY_MAX_LINES,
} from "@pf/protocol/constants";
import type { ApiClient } from "./api.ts";
import {
	type ApiFailure,
	ApiRequestError,
	failureOf,
	isUnknownOutcome,
	networkFailure,
} from "./api-failure.ts";
import type { Intent } from "./intent-key.ts";

export type EntryPage = NonNullable<
	Awaited<ReturnType<ApiClient["entries"]["get"]>>["data"]
>;
export type Entry = EntryPage["items"][number];

export type EntryInput = {
	readonly displayName?: string;
	readonly body: string;
};

export type PostOutcome =
	| { readonly kind: "posted"; readonly entry: Entry }
	| {
			readonly kind: "rejected";
			readonly failure: ApiFailure;
			/** 이번 요청은 저장되지 않았지만 같은 키의 앞선 요청은 결과를 모른다. */
			readonly mayBeSaved: boolean;
	  }
	| { readonly kind: "unknown"; readonly failure: ApiFailure };

export const ENTRIES_QUERY_KEY = ["entries"] as const;
export const PAGE_LIMIT = 20;
/** 창 복귀 때 다시 읽는 상한(페이지) — 무한 조회는 펼친 페이지를 모두 차례로 다시 받는다. */
export const MAX_FOCUS_REFETCH_PAGES = 5;
export const REQUEST_TIMEOUT_MS = 15_000;

/** 서버 코드가 아니라 화면이 붙이는 표시 — 로그인이 끝나 자동 재전송을 멈췄다. */
export const SIGNED_OUT = "signed_out";

const CONFLICT_RETRIES = 3;
const CONFLICT_DELAY_MS = 1_000;

// 서버의 `EntryBody` 와 같은 순서로 다듬는다.
function normalizeBody(raw: string): string {
	return raw.normalize("NFC").trim();
}

/** 서버가 세는 방식의 글자 수 — UTF-16 길이가 아니라 코드포인트다. */
export function countBodyChars(raw: string): number {
	return [...normalizeBody(raw)].length;
}

export function checkBody(
	raw: string,
): "empty" | "too_long" | "too_many_lines" | undefined {
	const body = normalizeBody(raw);
	if (body === "") return "empty";
	if ([...body].length > ENTRY_BODY_MAX_CHARS) return "too_long";
	if (body.split("\n").length > ENTRY_BODY_MAX_LINES) return "too_many_lines";
	return undefined;
}

const NEAR_LIMIT = 450;

/** 글자 수 안내 — 반환값은 `guestbook` 문구 키다. 넘었다는 경계는 `checkBody` 의 `too_long` 과 같다. */
export function limitNotice(
	count: number,
): "nearLimit" | "overLimit" | undefined {
	if (count > ENTRY_BODY_MAX_CHARS) return "overLimit";
	return count > NEAR_LIMIT ? "nearLimit" : undefined;
}

function isEntry(value: unknown): value is Entry {
	const entry = value as Partial<Entry> | null;
	return typeof entry?.id === "string" && typeof entry.body === "string";
}

/** 목록 한 페이지 — 실패와 계약 밖 응답은 `ApiRequestError` 를 던진다. */
export async function fetchEntries(
	api: ApiClient,
	cursor: string | null,
	signal: AbortSignal,
): Promise<EntryPage> {
	const result = await api.entries.get({
		query: { limit: PAGE_LIMIT, ...(cursor !== null && { cursor }) },
		fetch: { signal },
	});
	if (result.error !== null || !Array.isArray(result.data?.items)) {
		throw new ApiRequestError(failureOf(result));
	}
	return result.data;
}

async function sendEntry(
	api: ApiClient,
	intent: Intent<EntryInput>,
): Promise<
	| { readonly kind: "posted"; readonly entry: Entry }
	| { readonly kind: "failed"; readonly failure: ApiFailure }
> {
	try {
		const result = await api.entries.post(intent.input, {
			headers: { "idempotency-key": intent.key },
			fetch: { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
		});
		// 작성 응답은 `{ entry, traceId }` 다.
		return result.error === null && isEntry(result.data?.entry)
			? { kind: "posted", entry: result.data.entry }
			: { kind: "failed", failure: failureOf(result) };
	} catch {
		return { kind: "failed", failure: networkFailure() };
	}
}

/**
 * 글 작성. 던지지 않는다. 401 의 1회 재시도와 409 의 3회 재시도를 여기서 맡는다.
 * `mayBeSaved` 는 이 키로 앞서 보낸 요청의 결과를 모른다는 뜻이다. 그때의 401·429 는 서버가 키를 보기 전에 낸 것이라
 * 답이 아니고, 새 세션으로 다시 보내면 키의 범위(행위자)가 달라져 글이 두 개가 될 수 있다.
 */
export async function postEntry(
	api: ApiClient,
	intent: Intent<EntryInput>,
	mayBeSaved: boolean,
	deps: {
		/** 세션을 새로 받는다. 거짓이면 로그인이 끝난 것이라 사용자 확인 없이 다시 보내지 않는다. */
		readonly refreshSession: () => Promise<boolean>;
		readonly sleep: (ms: number) => Promise<void>;
	},
): Promise<PostOutcome> {
	let uncertain = mayBeSaved;
	let conflicts = 0;
	let refreshed = false;
	for (;;) {
		const sent = await sendEntry(api, intent);
		if (sent.kind === "posted") return sent;
		const { failure } = sent;
		if (failure.status === 409 && failure.code === "request_in_progress") {
			uncertain = true;
			if (conflicts === CONFLICT_RETRIES) return { kind: "unknown", failure };
			conflicts += 1;
			await deps.sleep(CONFLICT_DELAY_MS);
			continue;
		}
		const unanswered =
			uncertain && (failure.status === 401 || failure.status === 429);
		if (unanswered || isUnknownOutcome(failure)) {
			return { kind: "unknown", failure };
		}
		if (failure.status === 401 && !refreshed) {
			refreshed = true;
			// 세션을 못 받았으면 다시 보낸 요청이 401 로 알려 준다.
			// 로그인이 끝난 채 다시 보내면 손님 글로 공개되고 작성자가 지울 수 없다.
			if (await deps.refreshSession().catch(() => true)) continue;
			return {
				kind: "rejected",
				failure: { ...failure, code: SIGNED_OUT },
				mayBeSaved: uncertain,
			};
		}
		return { kind: "rejected", failure, mayBeSaved: uncertain };
	}
}

/**
 * 이 탭에서 보낸 글과 조회한 페이지를 합친다. 읽기 모델이 늦어도 보낸 글이 사라지지 않고,
 * 같은 글은 조회한 쪽이 이긴다. `id` 는 시간순(uuid v7)이라 문자열 비교로 최신순이 된다.
 */
export function mergeEntries(
	sent: readonly Entry[],
	pages: readonly EntryPage[],
): Entry[] {
	const byId = new Map(sent.map((entry) => [entry.id, entry]));
	for (const page of pages) {
		for (const entry of page.items) byId.set(entry.id, entry);
	}
	return [...byId.values()].sort((a, b) => (a.id < b.id ? 1 : -1));
}

const RELATIVE_STEPS = [
	["year", 31_536_000],
	["month", 2_592_000],
	["day", 86_400],
	["hour", 3_600],
	["minute", 60],
] as const;

/** 상대 시간. 1분 미만과 미래(시계 어긋남)는 `undefined` — 화면이 "방금"을 쓴다. */
export function relativeTime(
	locale: string,
	iso: string,
	now: number,
): string | undefined {
	const elapsed = (now - Date.parse(iso)) / 1000;
	const step = RELATIVE_STEPS.find(([, size]) => elapsed >= size);
	if (step === undefined) return undefined;
	const [unit, size] = step;
	return new Intl.RelativeTimeFormat(locale).format(
		-Math.floor(elapsed / size),
		unit,
	);
}
