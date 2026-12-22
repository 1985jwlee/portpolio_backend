# ADR-025: 쿼리 계층(Drizzle 빌더 기본, 측정으로 정당화된 raw 탈출구)
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 S1-4에서 뼈대를 구현했다. `packages/db`의 `UnitOfWork`·`TxContext`·`ReadDb`가 결정 3을 구조로 강제하고, `check-purity`의 `B11-write`·`B11-raw-sql`이 CI에서 지킨다. raw SQL은 `packages/db/src/adapter/postgres/raw/`의 파일 다섯 개뿐이고, `identity` 어댑터는 전부 빌더(T0)로 쓴다. outbox/inbox 선점, LISTEN, 배치 삭제 같은 나머지 레지스트리 행은 S3·S6에서 만든다.
- 근거: 사용자 제안("Drizzle ORM 을 기본으로 하고, ORM 한계로 개선이 어려우면 Bun.sql 로 처리") / G4·G10 로컬 실측(tech-stack §11.1) / ADR-017·019·021
- 관련 문서: [tech-stack.md](../domains/tech-stack.md), [design/01](../design/01-repository-structure.md), [F16](../design/features/16-cross-cutting.md)

## 맥락
스키마 정본과 마이그레이션에는 Drizzle을 쓰기로 이미 정했다(ADR-022). 그런데 런타임 쿼리를 빌더로 쓸지 raw SQL로 쓸지는 정하지 않았다. feature 문서의 SQL 조각은 뜻을 설명하려고 넣은 것인데 raw로 구현하라는 뜻으로 읽혔다. 또 "느리면 raw"를 그냥 허용하면 트랜잭션 경계가 깨질 수 있다. 별도 연결로 보낸 쿼리는 명령의 원자성 밖에 있기 때문이다.

## 결정
1. **기본은 Drizzle 쿼리 빌더**(`adapter/postgres`)다. 컬럼 이름이 바뀌면 컴파일 오류로 잡히는 타입 안전성 때문이다.
2. 빌더로 쓸 수 없거나 측정이 정당화한 곳에서만 raw로 간다. raw의 1순위는 같은 `tx` 객체에서 실행하는 `sql` 템플릿이다. 별도 연결은 아래 T2의 세 경우뿐이다.
3. **모든 쓰기(INSERT·UPDATE·DELETE, CRUD의 C·U·D)는 반드시 트랜잭션 안에서 실행한다.** 한 문장짜리 쓰기도 예외 없이 `uow.run`으로 감싼다(자동 커밋 쓰기 금지). 아래 "쓰기와 트랜잭션" 절을 본다.
4. usecase, service, domain은 Drizzle 타입을 모른다(포트 뒤, B2·B3 그대로). Drizzle은 `adapter/postgres`와 `packages/db` 안에서만 쓴다. 쓰기 포트가 첫 인자로 받는 `tx`(`TxContext`)는 usecase가 `@pf/db`에서 타입으로만 받아 그대로 넘긴다. usecase가 Drizzle API를 직접 부르지는 않는다(DV-038, DV-042).

## 설계 상세

### 수준 (Tier)
| 수준 | 방식 | 트랜잭션 | 쓰는 곳 |
|---|---|---|---|
| **T0** | Drizzle 빌더 | 호출자의 `tx` | 기본. CRUD, 커서 조회, 프로젝터 UPSERT(`onConflictDoUpdate` + `setWhere`), 멱등 키 선점, 유일 키 INSERT, 단순 선점(`.for('update', { skipLocked: true })`) |
| **T1** | 같은 `tx`의 `sql` 템플릿 | 호출자의 `tx` 그대로 | 빌더로 쓰기 어렵거나 측정이 요구한 쿼리. 집합체 선두 규칙(`NOT EXISTS`)이 붙은 선점 CTE, 배치 삭제(`DELETE … WHERE ctid IN (SELECT … LIMIT n)`), `pg_notify`, 재구성 `RENAME` DDL |
| **T2** | 별도 연결(Bun.sql `reserve()`/전용) | 트랜잭션 밖 | LISTEN 전용 연결, 리더 선출 advisory lock 연결, (필요하면) 오래 걸리는 읽기 전용 배치 |

- 명령이나 이벤트 처리 usecase가 연 트랜잭션 안에서는 T0·T1만 쓴다. T2는 처음부터 트랜잭션이 없는 곳에만 쓴다.
- T1은 같은 연결, 같은 트랜잭션이라 도메인 변경과 outbox의 원자성이 유지된다.

### 쓰기와 트랜잭션 (C·U·D 전부)

| 규칙 | 내용 |
|---|---|
| 전수 | 명령 usecase의 변경만이 아니다. 잡, 정리, 집계, 재구성, 세션 갱신(`last_seen_at`), reaper, `trace_step` 기록, 시드, 관리 CLI의 쓰기도 전부 `UnitOfWork.run` 안에서 실행한다 |
| 단문도 감싼다 | 쓰기가 한 문장이어도 `uow.run`으로 연다. 늘 같은 경로를 타고, 감사(`trace_id`·`tx.now`)와 시간 제한(`statement_timeout`)이 한 곳에서 걸리기 때문이다. `identity`의 `TouchSession`이 이렇게 조건부 UPDATE 한 문장을 감싼다 |
| 구조로 강제 | `DbPool`이 밖으로 주는 핸들은 읽기 전용 `ReadDb`(`select`·`selectDistinct`·`selectDistinctOn`·`$count`)뿐이다. `insert`/`update`/`delete`와 쓰기 `execute`는 `UnitOfWork`가 주는 `TxContext`에만 있다. 그래서 트랜잭션 없이 쓰는 코드는 컴파일되지 않는다. `UnitOfWork`는 `run` 안에서 다시 `run`을 부르는 중첩도 막는다 |
| 배치 | 대량 삭제와 집계는 배치마다(예: 1000행) 짧은 트랜잭션으로 나눈다. 긴 트랜잭션 하나로 묶지 않는다 |
| T2 | 별도 연결(T2)은 읽기, 세션 락, LISTEN 전용이다. T2로는 쓰지 않는다 |
| 마이그레이션 | 마이그레이션 실행기가 자체 트랜잭션으로 적용한다(G10: 대기 중인 마이그레이션은 한 트랜잭션) |
| 읽기 | 조회 usecase는 `ReadDb`를 쓰고 트랜잭션을 열지 않는다(필요하면 `READ ONLY`) |
| 검사 | `check-purity`가 swc AST로 두 규칙을 본다. `B11-write`는 `adapter/postgres` 밖에서 `insert`·`update`·`delete` 이름의 메서드 호출과 문자열·템플릿 리터럴·`sql.raw`를 넘기는 `execute` 호출을 잡는다(DB와 무관한 `packages/infra`의 memory·crypto, `packages/testkit`은 제외). `B11-raw-sql`은 `adapter/postgres/raw/` 밖의 `sql` 태그(`sql<T>` 포함)와 `sql.raw` 호출을 잡는다. `ReadDb`로 쓰려 하면 타입 오류와 런타임 거절이 나는지는 `packages/db/test/read-db.test.ts`가 시험한다 |

`B11-write`는 호출 대상 객체를 가리지 않는다. 그래서 포트 메서드 이름에도 `insert`·`update`·`delete`를 쓰지 않는다(DV-040, 예: `SessionRepository.add`).

### raw로 가는 조건 (둘 중 하나)
1. **표현 불가**: 빌더로 쓸 수 없거나, 쓰면 뜻이 흐려지는 문장(예: 선점 CTE).
2. **측정**: 같은 쿼리를 빌더와 raw로 각각 N회(제안: 1000회, 워밍업 제외) 돌려 비교했더니 차이가 그 경로의 p95 예산을 위협할 때. 그 전에 `EXPLAIN ANALYZE`로 실행 계획과 인덱스부터 고친다. 느린 원인은 대개 ORM이 아니라 계획이다.

### raw 관리 규칙
| 규칙 | 내용 |
|---|---|
| 위치 | 손으로 쓴 SQL은 `adapter/postgres/raw/<이름>.ts`에만 둔다. 모듈은 `modules/<m>/src/adapter/postgres/raw/`, 패키지는 `packages/<p>/src/adapter/postgres/raw/`다(DV-016). 빌더 코드는 다른 파일에 둔다 |
| 머리말 | 파일마다 ① raw로 간 이유(표현 불가 또는 측정 근거 링크) ② `EXPLAIN` 요약 ③ 쓰는 인덱스를 적는다. 표를 읽지 않는 문장(설정, 잠금, 권한, NOTIFY)은 ①만 적는다 |
| 타입 | raw가 돌려주는 행은 런타임 검증(TypeBox `Value.Check`)으로 타입을 보장한다. 컬럼이 바뀌어도 컴파일 오류가 나지 않는 약점을 메운다. 지금 결과 행을 읽어 쓰는 raw는 `grants.ts`의 두 질의(`current_user`, 소유 스키마 목록)뿐인데, 이를 읽는 `packages/db/src/migrations.ts`는 `Value.Check` 대신 열 값을 `typeof`로만 본다(`@pf/db`는 TypeBox에 의존하지 않는다). 이 규칙에 맞출지는 아직 정하지 않았다 |
| 시험 | raw 쿼리마다 실제 Postgres 통합 시험을 하나 이상 둔다(경합이 있는 것은 08의 동시성 시험) |
| 목록 | 아래 레지스트리에 한 줄씩 등록한다. CI(`B11-raw-sql`)가 보는 것은 위치다. `raw/` 밖의 `sql` 태그는 실패시키지만, `raw/` 안 파일이 목록에 있는지는 보지 않는다. 등록은 파일 머리말("raw SQL 레지스트리(ADR-025)")과 리뷰로 지킨다 |
| DDL | 마이그레이션의 raw 객체(부분 인덱스, 함수, 트리거)는 G10 규칙(tech-stack §11.1)과 같은 목록으로 관리한다 |

### raw 레지스트리
| 쿼리 | 수준 | 이유 | 기능 · 상태 |
|---|---|---|---|
| outbox/inbox 선점(집합체 선두 `NOT EXISTS` + `SKIP LOCKED` + 토큰 발급) | T1 | 표현 불가(빌더로 쓸 수 있는지는 아직 확인하지 않음, 검증 방법 참고) | EV-02·04 · S3-3·S3-4 |
| 리더 선출 `pg_try_advisory_lock` | T2 | 세션 소유 락, 전용 연결 | EV-02 · S3-3 |
| `LISTEN` | T2 | 드라이버 기능 | EV-13 · S3 |
| `pg_notify(채널, 페이로드)` | T1 | 빌더에 NOTIFY가 없고 `NOTIFY` 문은 바인드 매개변수를 못 받는다. 채널 이름은 식별자 모양만 받는다 | EV-13 · S1-8 구현 (`packages/db/src/adapter/postgres/raw/notify.ts`, `PostgresEventTransport`가 씀) |
| 배치 삭제(`ctid` 서브쿼리 + LIMIT) | T1 | PG에 `DELETE … LIMIT`이 없다 | EV-10 · S6-6 |
| 재구성 `RENAME`/락 순서 | T1 | DDL | GB-26 · S6-5 |
| 트랜잭션 시간 제한 `set_config('statement_timeout' 등, 값, true)` | T1 | 표현 불가. 빌더에 `SET`이 없고 `SET LOCAL`은 바인드 매개변수를 받지 않는다 | S1-4 구현 (`packages/db/src/adapter/postgres/raw/tx-settings.ts`) |
| 마이그레이션 동시 실행 잠금 `pg_advisory_lock(hashtext('pf-migrate'))` | T2 | 세션 소유 락. 예약한 한 연결에서 걸고 푼다(리더 선출 행과 같은 성격) | S1-4 구현 (`…/raw/migration-lock.ts`) |
| 권한 적용 `GRANT`/`REVOKE`(`roles.json`) | T1 | DCL이라 빌더에 없다. 식별자는 `sql.identifier`, 권한어는 화이트리스트 | S1-4 구현 (`…/raw/grants.ts`) |
| 헬스 검사 `SELECT 1` | 트랜잭션 밖, 읽기만 | `ReadDb`에는 select 계열 빌더만 있어 `SELECT 1`을 빌더로 쓸 수 없다 | S1-11 구현 (`…/raw/ping.ts`, api `/readyz`·worker `/healthz`) |

나머지(글/반응/신고 CRUD, `ListEntries` 키셋 조회, 프로젝터 UPSERT, `request_key` 선점)는 T0다. 이미 구현된 `identity`의 세션·사용자·`request_key` 저장소도 전부 T0다.

## 대안과 기각 이유
- **전부 raw SQL**: 타입 안전성을 잃고, 마이그레이션 정본과 맞추기도 어려워진다.
- **전부 빌더(탈출구 금지)**: 선점 CTE 같은 문장을 억지로 빌더로 쓰면 뜻이 흐려진다.
- **"느리면 별도 연결의 raw"**: 트랜잭션 경계가 깨진다(원자성 위반). T2를 처음부터 트랜잭션 밖으로 묶어 둔 이유다.
- **Kysely 같은 다른 쿼리 빌더를 함께 씀**: 도구가 둘이 될 뿐 얻는 것이 없다.

## 결과
- 얻는 것: 기본은 타입 안전하고, 예외는 이유·측정·시험이 남는 목록으로 관리된다.
- 치르는 것: `raw/` 파일마다 머리말, 검증, 시험을 붙이는 규율이 필요하다. 빌더 쿼리는 DB 없이 단위 시험하기 어려워 통합 시험 비중이 커진다(08).

## 위험과 완화
| 위험 | 완화 |
|---|---|
| raw가 늘어 타입 안전성이 사라짐 | 레지스트리와 CI 검사, 반환 행 런타임 검증 |
| 빌더 오버헤드를 과대평가해 쓸데없는 raw가 생김 | 탈출 조건 2(측정)와 계획 먼저 고치기 |
| Drizzle 0.45.x → 1.0 업그레이드 | raw가 한곳에 모여 있어 영향 범위를 파악하기 쉽다(ADR-022 재검토 조건) |
| 빌더로 쓸 수 있는 선점 CTE를 raw로 둠 | 선점 쿼리를 처음 쓸 때 빌더로 쓸 수 있는지 시험하고, 되면 T0로 내린다 |

## 검증 방법
- 선점 쿼리의 빌더 표현 가능성: 원래 S0-4에서 보기로 했다. 그런데 S0-4(G4) 스파이크는 선점을 Bun.sql raw 문장으로 시험했고(`spikes/g4-g10-db/g4.ts`), 빌더(`.for('update', { skipLocked: true })` + 서브쿼리)와 집합체 선두 규칙을 빌더로 쓸 수 있는지는 보지 않았다. 선점 쿼리를 처음 구현하는 S3-3에서 확인하고 레지스트리를 고친다.
- `check-purity`: `raw/` 밖의 `sql` 템플릿 사용 검출(`B11-raw-sql`, `bun run arch`, 시험 `scripts/check-purity.test.ts`).
- 08: 명령 트랜잭션 안에서 T2를 부르지 않는지 구조 검사. 이 검사는 아직 없다. `TxContext`는 T2 연결을 내주지 않고, 지금 T2를 쓰는 곳은 마이그레이션 실행기의 잠금 연결(`packages/db/src/migrations.ts`) 하나뿐이다.

## 실서비스라면
쿼리 성능 회귀는 CI의 `EXPLAIN` 스냅샷과 슬로우 쿼리 경보로 막고, ORM과 raw의 경계는 코드 소유자 리뷰로 관리한다.

## 재검토 조건
raw 비율이 커져(예: 전체 쿼리의 20% 초과) 빌더의 이점이 줄 때. Drizzle 1.0 업그레이드. 빌더 오버헤드가 실제로 p95 예산을 위협할 때.

## 관련 ADR
ADR-017, ADR-019, ADR-021, ADR-022, ADR-023

## 개정 이력
- 2026-11-23: S1-4 구현에 맞춰 레지스트리에 `packages/db` raw 세 행(`tx-settings`·`migration-lock`·`grants`)을 더했다(DV-016).
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 내용상 바꾼 것은 다음과 같다. 레지스트리를 "제안"에서 현재 목록으로 바꾸고 행마다 구현 상태를 적었다. 구현된 `notify.ts`(S1-8)를 `pg_notify` 행으로 나누고, 등록돼 있지 않던 `ping.ts`(S1-11) 행을 더했다. 검사 칸을 실제 규칙(`B11-write`·`B11-raw-sql`, AST 판정, 제외 경로, `read-db.test.ts`)으로 고쳤다(DV-004, DV-015, TD-1). CI는 raw의 위치만 보고 등록 여부는 보지 않는다는 것을 목록 규칙에 적었다. 결정 4에 `tx`를 타입으로만 넘긴다는 점(DV-038, DV-042)을, 검사 절에 포트 메서드 이름 제약(DV-040)을 더했다. S0-4가 선점 쿼리의 빌더 표현을 확인하지 않았다는 사실을 검증 방법에 적고 그 확인을 S3-3으로 옮겼다. 2차 점검에서 raw 반환 행 검증 규칙과 지금 코드가 다르다는 것(`migrations.ts`의 `typeof` 확인, `packages/db/package.json`에 TypeBox 없음)을 raw 관리 규칙의 타입 칸에 적었다. 규칙을 고칠지 코드를 고칠지는 정하지 않았다.
