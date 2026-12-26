// 공개 표면 — 이 파일이 db 가 내보내는 이름의 유일한 목록이다. `export *` 를 쓰지 않는다.

export type { AdvisoryLeader } from "./adapter/postgres/raw/advisory-leader.ts";
export { createAdvisoryLeader } from "./adapter/postgres/raw/advisory-leader.ts";
export { notify } from "./adapter/postgres/raw/notify.ts";
export { ping } from "./adapter/postgres/raw/ping.ts";
export type { MigrationModule } from "./migrations.ts";
export { runMigrations } from "./migrations.ts";
export type { DbPool, PoolStats, ReadDb } from "./pool.ts";
export { createDbPool } from "./pool.ts";
export type {
	TxContext,
	TxMetrics,
	TxObservers,
	TxOptions,
	TxOutcome,
	TxRetryReason,
	UnitOfWork,
} from "./unit-of-work.ts";
export {
	classifyDbError,
	PostgresUnitOfWork,
	SLOW_TX_THRESHOLD_MS,
	TX_OUTCOMES,
	TX_RETRY_REASONS,
} from "./unit-of-work.ts";
