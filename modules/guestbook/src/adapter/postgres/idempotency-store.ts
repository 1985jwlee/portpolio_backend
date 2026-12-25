// 멱등 저장소의 Postgres 어댑터 — guestbook.request_key 를 쓴다. 동작은 identity 의 저장소와 같다. claim·complete 는 호출자가 연 같은 tx 안에서 불린다.
// 드라이버 오류는 값이 실리지 않은 AppError 로만 낸다(guarded).
import type { TxContext } from "@pf/db";
import {
	type ClaimOutcome,
	type Faults,
	IdempotencyKeyReuseError,
	type IdempotencyScope,
	RequestInProgressError,
	Result,
	type StoredResponse,
} from "@pf/kernel";
import { and, eq, lt } from "drizzle-orm";
import type { GuestbookIdempotencyStore } from "../../port/idempotency-store.ts";
import { guarded } from "./entry-repository.ts";
import { requestKey } from "./schema.ts";

// 03 §3 — 같은 키는 24시간 동안 재생된다. 이보다 오래된 행은 새 요청이 인수한다(정리는 보관 규칙 몫이다).
const REPLAY_WINDOW_MS = 24 * 60 * 60 * 1000;
// UoW 가 tx 마다 거는 lock_timeout 이 내는 SQLSTATE — 같은 키를 쥔 다른 tx 가 안 끝난 채로 2초가 지난 것이다.
const LOCK_NOT_AVAILABLE = "55P03";

/** testkit 의 `FAULT_POINTS.GUESTBOOK_IDEMPOTENCY_AFTER_RESERVE` 와 같은 이름이다. */
export const GUESTBOOK_IDEMPOTENCY_AFTER_RESERVE =
	"guestbook.idempotency.after_reserve";

const inProgress = (): RequestInProgressError =>
	new RequestInProgressError({ message: "같은 키의 요청이 아직 처리 중이다" });

export class PgGuestbookIdempotencyStore implements GuestbookIdempotencyStore {
	readonly #faults: Faults;

	constructor(faults: Faults) {
		this.#faults = faults;
	}

	async claim(
		tx: TxContext,
		scope: IdempotencyScope,
	): Promise<
		Result<ClaimOutcome, IdempotencyKeyReuseError | RequestInProgressError>
	> {
		// 24시간 경계는 앱에서 밀리초 산술로 구해 한 값으로 바인드한다 — DB interval 산술을 쓰지 않는다.
		const staleBefore = new Date(tx.now.getTime() - REPLAY_WINDOW_MS);
		let claimed: readonly unknown[];
		try {
			// 같은 키를 쥔 다른 tx 가 있으면 이 문장이 그 tx 가 끝나기를 기다린다. 끝난 뒤 새 행으로 WHERE 를 다시 평가하므로
			// 24시간 안의 행은 0행이 되어 아래 읽기로 간다.
			claimed = await guarded(() =>
				tx.db
					.insert(requestKey)
					.values({
						actorKey: scope.actorKey,
						key: scope.key,
						requestHash: scope.requestHash,
						status: "in_progress",
						createdAt: tx.now,
					})
					.onConflictDoUpdate({
						target: [requestKey.actorKey, requestKey.key],
						set: {
							requestHash: scope.requestHash,
							status: "in_progress",
							responseStatus: null,
							responseBody: null,
							createdAt: tx.now,
						},
						setWhere: lt(requestKey.createdAt, staleBefore),
					})
					.returning({ key: requestKey.key }),
			);
		} catch (error) {
			// guarded 는 sqlstate 를 details 에 싣는다. 55P03 은 UoW 분류로는 503 이지만 03 §3 은 409 를 요구한다.
			if (isLockTimeout(error)) {
				return Result.err(inProgress());
			}
			throw error;
		}
		if (claimed.length === 1) {
			await this.#faults.hit(GUESTBOOK_IDEMPOTENCY_AFTER_RESERVE);
			return Result.ok({ kind: "claimed" });
		}
		return this.#classifyExisting(tx, scope);
	}

	async complete(
		tx: TxContext,
		scope: IdempotencyScope,
		response: StoredResponse,
	): Promise<void> {
		await guarded(() =>
			tx.db
				.update(requestKey)
				.set({
					status: "done",
					responseStatus: response.status,
					responseBody: { ...response.body },
				})
				.where(
					and(
						eq(requestKey.actorKey, scope.actorKey),
						eq(requestKey.key, scope.key),
					),
				),
		);
	}

	async #classifyExisting(
		tx: TxContext,
		scope: IdempotencyScope,
	): Promise<
		Result<ClaimOutcome, IdempotencyKeyReuseError | RequestInProgressError>
	> {
		const rows = await guarded(() =>
			tx.db
				.select()
				.from(requestKey)
				.where(
					and(
						eq(requestKey.actorKey, scope.actorKey),
						eq(requestKey.key, scope.key),
					),
				)
				.limit(1),
		);
		const row = rows[0];
		if (row === undefined) {
			// 선점이 0행이었는데 행이 없다 — 그 사이 정리 규칙이 지웠다. 다시 시도하면 선점된다.
			return Result.err(inProgress());
		}
		if (row.requestHash !== scope.requestHash) {
			return Result.err(
				new IdempotencyKeyReuseError({
					message: "같은 키가 다른 요청에 이미 쓰였다",
				}),
			);
		}
		if (
			row.status === "done" &&
			row.responseStatus !== null &&
			row.responseBody !== null
		) {
			return Result.ok({
				kind: "replay",
				response: { status: row.responseStatus, body: row.responseBody },
			});
		}
		return Result.err(inProgress());
	}
}

function isLockTimeout(error: unknown): boolean {
	// guarded 가 던진 AppError 의 details 에서 sqlstate 를 읽는다 — cause 는 싣지 않으므로 원본 오류는 없다.
	if (typeof error !== "object" || error === null) {
		return false;
	}
	const details: unknown = Reflect.get(error, "details");
	return (
		typeof details === "object" &&
		details !== null &&
		Reflect.get(details, "sqlstate") === LOCK_NOT_AVAILABLE
	);
}
