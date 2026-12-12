// 시험용 감사 기록기 — 받은 항목을 쌓는다. 실패 주입을 켜면 기록 대신 던진다.
import type { TxContext } from "@pf/db";
import type { AuditEntry, AuditWriter } from "@pf/kernel";

export class RecordingAuditWriter implements AuditWriter<TxContext> {
	readonly entries: AuditEntry[] = [];
	#fault: Error | null = null;

	failNextWith(error: Error): void {
		this.#fault = error;
	}

	async record(_tx: TxContext, entry: AuditEntry): Promise<void> {
		if (this.#fault !== null) {
			const error = this.#fault;
			this.#fault = null;
			throw error;
		}
		this.entries.push(entry);
	}
}
