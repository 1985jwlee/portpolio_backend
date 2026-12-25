// api 가 쓰는 포트 구현 묶음 — 어떤 구현을 꽂는지 정하는 유일한 자리(조립, F16 §9.3 4단계).
// 포트 묶음을 만들기만 한다 — 이 묶음을 받아 usecase 를 짓는 곳은 각 모듈의 조립 함수다(identity 는 identity-routes.ts).
import {
	type DbPool,
	PostgresUnitOfWork,
	type TxContext,
	type UnitOfWork,
} from "@pf/db";
import { PostgresAuditWriter } from "@pf/events/adapter/postgres/audit-writer";
import { PostgresOutboxWriter } from "@pf/events/adapter/postgres/outbox-writer";
import { PostgresTraceRecorder } from "@pf/events/adapter/postgres/trace-recorder";
import type { OutboxWriter } from "@pf/events-contract";
import type {
	EntryRepository,
	EntryViewReader,
	GuestbookIdempotencyStore,
	WriteLockReader,
	WriteLockRepository,
} from "@pf/guestbook";
import { PgEntryRepository } from "@pf/guestbook/adapter/postgres/entry-repository";
import { PgEntryViewRepository } from "@pf/guestbook/adapter/postgres/entry-view-repository";
import { PgGuestbookIdempotencyStore } from "@pf/guestbook/adapter/postgres/idempotency-store";
import { PgWriteLockRepository } from "@pf/guestbook/adapter/postgres/write-lock-repository";
import type {
	GithubClient,
	IdentityIdempotencyStore,
	SessionLookup,
	SessionRepository,
	UserRepository,
} from "@pf/identity";
import { HttpGithubClient } from "@pf/identity/adapter/github/github-client";
import { PgIdempotencyStore } from "@pf/identity/adapter/postgres/idempotency-store";
import { PgSessionRepository } from "@pf/identity/adapter/postgres/session-repository";
import { PgUserRepository } from "@pf/identity/adapter/postgres/user-repository";
import { MemoryRateLimiter } from "@pf/infra";
import type {
	AuditWriter,
	Clock,
	Faults,
	IdGenerator,
	RateLimiter,
} from "@pf/kernel";
import type { Logger } from "@pf/observability";

export type ApiPorts = {
	readonly clock: Clock;
	readonly ids: IdGenerator;
	readonly faults: Faults;
	readonly uow: UnitOfWork;
	readonly audit: AuditWriter<TxContext>;
	readonly sessions: SessionRepository & SessionLookup;
	readonly users: UserRepository;
	readonly idempotency: IdentityIdempotencyStore;
	readonly github: GithubClient;
	readonly limiter: RateLimiter;
	readonly outbox: OutboxWriter<TxContext>;
	readonly entries: EntryRepository;
	readonly entryViews: EntryViewReader;
	readonly writeLocks: WriteLockRepository & WriteLockReader;
	readonly guestbookIdempotency: GuestbookIdempotencyStore;
};

/** GitHub 클라이언트 설정 — 비밀은 이미 벗긴 문자열이다(`reveal` 은 호출하는 쪽에서 한다). */
export type GithubPortConfig = {
	readonly clientId: string;
	readonly clientSecret: string;
	readonly redirectUri: string;
};

export function createApiPorts(deps: {
	readonly pool: DbPool;
	readonly clock: Clock;
	readonly ids: IdGenerator;
	readonly faults: Faults;
	readonly log: Logger;
	readonly github: GithubPortConfig;
}): ApiPorts {
	return {
		clock: deps.clock,
		ids: deps.ids,
		faults: deps.faults,
		// 지표 관측자는 레지스트리가 생길 때(TD-8 8-11) 여기에 `metrics` 로 더한다 — 지금은 느린 tx warn 만 꽂는다.
		uow: new PostgresUnitOfWork(deps.pool, deps.clock, { log: deps.log }),
		audit: new PostgresAuditWriter(deps.faults),
		// pool.read 는 같은 주 DB 풀의 select 전용 래퍼다 — 쓰기는 UoW 가 넘긴 tx 를 탄다.
		sessions: new PgSessionRepository(deps.pool.read),
		users: new PgUserRepository(),
		idempotency: new PgIdempotencyStore(),
		github: new HttpGithubClient(deps.github),
		// 프로세스 메모리 구현 — 재시작하면 비고 인스턴스마다 따로 센다(ADR-024).
		limiter: new MemoryRateLimiter(deps.clock),
		outbox: new PostgresOutboxWriter(deps.faults, new PostgresTraceRecorder()),
		entries: new PgEntryRepository(),
		entryViews: new PgEntryViewRepository(deps.pool.read),
		writeLocks: new PgWriteLockRepository(deps.pool.read),
		guestbookIdempotency: new PgGuestbookIdempotencyStore(deps.faults),
	};
}
