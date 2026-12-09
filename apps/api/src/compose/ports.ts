// api 가 쓰는 포트 구현 묶음 — 어떤 구현을 꽂는지 정하는 유일한 자리(조립, F16 §9.3 4단계).
// 포트 묶음을 만들기만 한다 — 이 묶음을 받아 usecase 를 짓는 곳은 각 모듈의 조립 함수다(identity 는 identity-routes.ts).
import {
	type DbPool,
	PostgresUnitOfWork,
	type TxContext,
	type UnitOfWork,
} from "@pf/db";
import { PostgresAuditWriter } from "@pf/events/adapter/postgres/audit-writer";
import type { SessionLookup, SessionRepository } from "@pf/identity";
import { PgSessionRepository } from "@pf/identity/adapter/postgres/session-repository";
import type { AuditWriter, Clock, Faults, IdGenerator } from "@pf/kernel";
import type { Logger } from "@pf/observability";

export type ApiPorts = {
	readonly clock: Clock;
	readonly ids: IdGenerator;
	readonly faults: Faults;
	readonly uow: UnitOfWork;
	readonly audit: AuditWriter<TxContext>;
	readonly sessions: SessionRepository & SessionLookup;
};

export function createApiPorts(deps: {
	readonly pool: DbPool;
	readonly clock: Clock;
	readonly ids: IdGenerator;
	readonly faults: Faults;
	readonly log: Logger;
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
	};
}
