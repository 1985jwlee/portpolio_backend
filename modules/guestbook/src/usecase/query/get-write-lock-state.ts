// 화면에 알려 줄 쓰기 잠금 상태. 읽지 못하면 Err 다 — 대신 무엇으로 답할지는 api 조립부가 정한다(D16).
import { type AppError, Result } from "@pf/kernel";
import type { WriteLockReader } from "../../port/write-lock-reader.ts";
import { captureAppError } from "../capture-app-error.ts";

export type WriteLockState = {
	readonly writeLocked: boolean;
	readonly reason?: string;
};

export class GetWriteLockState {
	readonly #locks: WriteLockReader;

	constructor(deps: { readonly locks: WriteLockReader }) {
		this.#locks = deps.locks;
	}

	async execute(): Promise<Result<WriteLockState, AppError>> {
		const lock = await captureAppError(() => this.#locks.read());
		if (!lock.ok) {
			return lock;
		}
		const { locked, reason } = lock.value;
		return Result.ok({
			writeLocked: locked,
			...(locked && reason !== null && { reason }),
		});
	}
}
