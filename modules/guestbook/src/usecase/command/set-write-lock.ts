// 쓰기 잠금 스위치(GB-10) — 잠금 행과 감사 행을 같은 트랜잭션에 남긴다.
import type { TxContext, UnitOfWork } from "@pf/db";
import {
	type AppError,
	type AuditWriter,
	type CommandHandler,
	Result,
	type Uuid,
	ValidationError,
} from "@pf/kernel";
import { hasLoneSurrogate } from "../../domain/entry-body.ts";
import type { WriteLockRepository } from "../../port/write-lock-repository.ts";
import { captureAppErrorInTx } from "../capture-app-error.ts";

const REASON_MAX_CHARS = 200;

export type SetWriteLockInput = {
	readonly locked: boolean;
	/** 켤 때만 저장한다. */
	readonly reason?: string;
	readonly traceId: Uuid;
};

export type SetWriteLockResult = {
	readonly locked: boolean;
	readonly version: number;
};

export type SetWriteLockDeps = {
	readonly uow: UnitOfWork;
	readonly locks: WriteLockRepository;
	readonly audit: AuditWriter<TxContext>;
};

export class SetWriteLock
	implements CommandHandler<SetWriteLockInput, SetWriteLockResult, unknown>
{
	readonly #deps: SetWriteLockDeps;

	constructor(deps: SetWriteLockDeps) {
		this.#deps = deps;
	}

	async execute(
		_ctx: unknown,
		input: SetWriteLockInput,
	): Promise<Result<SetWriteLockResult, AppError>> {
		const { uow, locks, audit } = this.#deps;
		const { locked, traceId } = input;
		const reason = locked ? (input.reason ?? null) : null;
		if (
			reason !== null &&
			([...reason].length > REASON_MAX_CHARS || hasLoneSurrogate(reason))
		) {
			return Result.err(
				new ValidationError({ message: "잠금 사유가 올바르지 않다" }),
			);
		}
		return uow.run(
			(tx) =>
				captureAppErrorInTx(async () => {
					const { version } = await locks.set(tx, { locked, reason });
					// 서버 명령이라 행위자는 system 이다. 사유 문구는 감사 detail 에 싣지 않는다.
					await audit.record(tx, {
						category: "system",
						action: "write_lock_changed",
						actorRole: "system",
						outcome: "success",
						traceId,
						detail: { locked, version },
					});
					return { locked, version };
				}),
			{ name: "guestbook.set_write_lock" },
		);
	}
}
