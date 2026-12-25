// guestbook 조립과 라우트 처리기 — 글 작성·목록(POST·GET /api/entries). 조립 코드라 @pf/guestbook·@pf/identity 를 임포트할 수 있다(B13).
import type { TxContext, UnitOfWork } from "@pf/db";
import type { OutboxWriter } from "@pf/events-contract";
import {
	type EntryRepository,
	type EntryViewReader,
	type GetWriteLockState,
	type GuestbookActor,
	type GuestbookIdempotencyStore,
	ListEntries,
	PostEntry,
	type PostEntryInput,
	type PostEntryResult,
	type WriteLockRepository,
} from "@pf/guestbook";
import {
	type Actor,
	AnonymousNamePolicy,
	DisplayName,
	GetMe,
} from "@pf/identity";
import {
	AppError,
	Idempotent,
	type IdGenerator,
	type RateLimiter,
	Result,
} from "@pf/kernel";
import type { Logger } from "@pf/observability";
import { Elysia, t } from "elysia";
import {
	GuardChain,
	OriginGuard,
	RateLimitGuard,
	type RateLimitRule,
	type RequestContext,
	SchemaGuard,
	SessionGuard,
	type SessionGuardDeps,
} from "./guards.ts";
import {
	bareContext,
	type CookieAttributes,
	canonicalJson,
	passChain,
	type ResponseSink,
	setCookieHeader,
	setJsonHeaders,
	type WriteLockStatus,
} from "./identity-routes.ts";

const ROUTE = "/api/entries";
const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 50;

// 세션 하나의 한도 — 분당 5건(연속 5)·시간당 30건(AC-007).
const WRITE_ENTRY_LIMIT: RateLimitRule = {
	name: "write.entry",
	windows: [
		{ capacity: 5, refillPerSecond: 5 / 60 },
		{ capacity: 30, refillPerSecond: 30 / 3600 },
	],
};

// 모두가 나눠 쓰는 한도 — 새 세션을 만들어 도배하는 것을 묶는다(D15).
const WRITE_ENTRY_SITE_LIMIT: RateLimitRule = {
	name: "write.entry.site",
	scope: "site",
	windows: [
		{ capacity: 30, refillPerSecond: 30 / 60 },
		{ capacity: 200, refillPerSecond: 200 / 3600 },
	],
};

type EntryBodyInput = {
	readonly displayName?: string;
	readonly body: string;
};

type EntryQuery = {
	readonly limit?: number;
	readonly cursor?: string;
};

export type GuestbookRouteDeps = {
	readonly post: Idempotent<
		TxContext,
		GuestbookActor,
		PostEntryInput,
		PostEntryResult
	>;
	readonly list: ListEntries;
	readonly getMe: GetMe;
	readonly sessionCookie: CookieAttributes;
	readonly chains: {
		readonly post: GuardChain;
		readonly list: GuardChain;
	};
};

export function composeGuestbook(input: {
	readonly uow: UnitOfWork;
	readonly limiter: RateLimiter;
	readonly idempotency: GuestbookIdempotencyStore;
	readonly locks: WriteLockRepository;
	readonly entries: EntryRepository;
	readonly views: EntryViewReader;
	readonly outbox: OutboxWriter<TxContext>;
	readonly ids: IdGenerator;
	readonly guard: SessionGuardDeps;
	readonly publicOrigin: string;
	readonly sessionCookie: CookieAttributes;
	readonly log: Pick<Logger, "error">;
}): GuestbookRouteDeps {
	const { limiter, guard, log } = input;
	const postEntry = new PostEntry({
		locks: input.locks,
		entries: input.entries,
		outbox: input.outbox,
		ids: input.ids,
	});
	return {
		post: new Idempotent<
			TxContext,
			GuestbookActor,
			PostEntryInput,
			PostEntryResult
		>({
			name: "guestbook.post_entry",
			runner: input.uow,
			store: input.idempotency,
			body: (tx, actor, entry) => postEntry.executeIn(tx, actor, entry),
			encode: (result) => ({ status: 201, body: { ...result } }),
		}),
		list: new ListEntries({ views: input.views }),
		getMe: new GetMe({ anonymousNames: new AnonymousNamePolicy() }),
		sessionCookie: input.sessionCookie,
		chains: {
			// 세션 제한이 먼저다 — 거기서 막힌 요청은 전체 몫을 쓰지 않는다.
			post: new GuardChain([
				new OriginGuard(input.publicOrigin),
				// 여기서 세션을 발급하지 않는다 — 쿠키를 버리면 새 제한 버킷을 받게 된다(D4).
				new SessionGuard(guard, "required"),
				new RateLimitGuard(limiter, WRITE_ENTRY_LIMIT),
				new RateLimitGuard(limiter, WRITE_ENTRY_SITE_LIMIT, () =>
					log.error("site rate limit reached", {
						rule: WRITE_ENTRY_SITE_LIMIT.name,
					}),
				),
				new SchemaGuard(true),
			]),
			list: new GuardChain([new SessionGuard(guard, "optional")]),
		},
	};
}

/** 화면에 알리는 잠금 상태 — 읽지 못하면 "잠김"으로 답한다. 방명록의 장애가 로그인 메뉴를 깨뜨리지 않는다(D16). */
export function createWriteLockStatus(
	state: Pick<GetWriteLockState, "execute">,
	log: Pick<Logger, "error">,
): WriteLockStatus {
	return async () => {
		// `execute` 는 Err 로 알리지만, 던지는 경우까지 여기서 막아야 /api/me 가 500 이 되지 않는다.
		const read = await state
			.execute()
			.catch((error: unknown) => Result.err(error));
		if (read.ok) {
			const { writeLocked, reason } = read.value;
			return {
				writeLocked,
				...(reason !== undefined && { writeLockReason: reason }),
			};
		}
		log.error("write lock state unavailable", {
			"err.code": read.error instanceof AppError ? read.error.code : "unknown",
		});
		return { writeLocked: true };
	};
}

// 글에 남길 작성자. 로그인 사용자는 프로필 이름이고 요청 값은 버린다.
// 익명은 요청 값을 검증해 쓰고, 없으면 /api/me 가 보여 주는 이름이다(D5) — 그 이름을 `GetMe` 에서 그대로 받는다.
async function authorOf(
	actor: Actor,
	requested: string | undefined,
	getMe: GetMe,
): Promise<GuestbookActor> {
	const me = await getMe.execute(actor);
	if (!me.ok) {
		throw me.error;
	}
	let { displayName } = me.value;
	if (me.value.kind === "anonymous" && requested !== undefined) {
		const name = DisplayName.create(requested);
		if (!name.ok) {
			throw name.error;
		}
		displayName = name.value.value;
	}
	return {
		actorKey: actor.actorKey.value,
		sessionId: actor.sessionId.value,
		userId: me.value.userId ?? null,
		displayName,
	};
}

// 가드의 갱신 쿠키 — 이 두 경로는 다른 세션 쿠키를 내지 않는다.
function setRenewedCookie(
	set: ResponseSink,
	ctx: RequestContext,
	attributes: CookieAttributes,
): void {
	if (ctx.setCookie === undefined) {
		return;
	}
	set.headers["set-cookie"] = setCookieHeader(
		{
			name: ctx.setCookie.name,
			value: ctx.setCookie.value.reveal(),
			maxAgeSeconds: ctx.setCookie.maxAgeSeconds,
		},
		attributes,
	);
}

// POST /api/entries
async function handlePostEntry(
	ctx: RequestContext,
	deps: GuestbookRouteDeps,
	set: ResponseSink,
	body: EntryBodyInput,
): Promise<PostEntryResult> {
	const { actor, idempotencyKey } = ctx;
	// 체인이 required 세션과 Idempotency-Key 를 보장한다 — 비어 있으면 연결을 잘못한 프로그래머 오류다.
	if (actor === undefined || idempotencyKey === undefined) {
		throw new Error("/api/entries 에 행위자나 멱등 키 없이 도달했다");
	}
	const outcome = await deps.post.handle(
		await authorOf(actor, body.displayName, deps.getMe),
		{ body: body.body, traceId: ctx.traceId },
		{
			actorKey: actor.actorKey.value,
			key: idempotencyKey,
			requestHash: Bun.CryptoHasher.hash(
				"sha256",
				`POST ${ROUTE}\n${canonicalJson(body)}`,
				"hex",
			),
		},
	);
	if (!outcome.ok) {
		throw outcome.error;
	}
	const { response, replayed } = outcome.value;
	setJsonHeaders(set);
	if (replayed) {
		set.headers["idempotency-replayed"] = "true";
	}
	setRenewedCookie(set, ctx, deps.sessionCookie);
	set.status = response.status;
	// 저장소를 거치면 `Record<string, unknown>` 이 된다 — 위 `encode` 가 넣은 모양 그대로다.
	return response.body as PostEntryResult;
}

// GET /api/entries
async function handleListEntries(
	ctx: RequestContext,
	deps: GuestbookRouteDeps,
	set: ResponseSink,
	query: EntryQuery,
) {
	const page = await deps.list.execute(ctx.actor?.actorKey.value, {
		limit: query.limit ?? DEFAULT_PAGE_LIMIT,
		...(query.cursor !== undefined && { cursor: query.cursor }),
	});
	if (!page.ok) {
		throw page.error;
	}
	setJsonHeaders(set);
	setRenewedCookie(set, ctx, deps.sessionCookie);
	return page.value;
}

/** 오류는 던진다 — AppError → HTTP 매핑은 createApiApp 의 onError 한 곳이 한다. */
export function createGuestbookRoutes(
	getDeps: () => GuestbookRouteDeps,
	traceId: () => string,
) {
	return new Elysia()
		.post(
			ROUTE,
			async ({ request, body, set }) => {
				const deps = getDeps();
				const ctx = await passChain(
					deps.chains.post,
					bareContext(request, ROUTE, traceId()),
				);
				return handlePostEntry(ctx, deps, set, body);
			},
			{
				body: t.Object({
					displayName: t.Optional(t.String()),
					body: t.String(),
				}),
			},
		)
		.get(
			ROUTE,
			async ({ request, query, set }) => {
				const deps = getDeps();
				const ctx = await passChain(
					deps.chains.list,
					bareContext(request, ROUTE, traceId()),
				);
				return handleListEntries(ctx, deps, set, query);
			},
			{
				query: t.Object({
					limit: t.Optional(t.Integer({ minimum: 1, maximum: MAX_PAGE_LIMIT })),
					cursor: t.Optional(t.String()),
				}),
			},
		);
}
