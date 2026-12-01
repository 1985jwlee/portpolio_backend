# 코드 해설 — UoW 관측(느린 tx warn·지표 보고 경로)과 드라이버 cause 정화 (TD-8 8-1 잔여·8-10)

## TL;DR — 이 변경을 한 문장으로
- `PostgresUnitOfWork.run` 이 끝날 때 한 곳에서 "느린 트랜잭션" 경고와 지표 보고를 하고, DB 드라이버 오류는 `cause` 를 떼어 바인드 값이 로그·직렬화로 새지 않게 했다.

## 전체 그림
- 위치: `packages/db/src/unit-of-work.ts` 하나가 본체이고, `apps/api/src/compose/` 가 Logger 를 꽂고, identity 두 usecase 가 이름표(`name`)를 단다. 나머지는 시험·문서다.
- 왜 필요한가: (1) 느린 트랜잭션을 운영에서 볼 길이 없었다(8-1). (2) Drizzle 의 `DrizzleQueryError`·Bun.SQL 의 `PostgresError.detail` 이 바인드 값을 담은 채 `cause` 로 따라다녀 `Bun.inspect`·로그에 사용자 값이 나올 수 있었다(8-10).
- 결정(사용자 선택): 지표는 보고 호출 경로까지만 만들고 `MetricsRegistry`·`/metrics` 노출은 새 TD 8-11 로 미룬다(Q1=B). 정화는 UoW 한 곳에서 한다(Q2=B). 그래서 지금은 `metrics` 를 꽂지 않아 운영에서 `retried`·`finished` 는 어디에도 가지 않는다. 느린 tx warn 만 실제로 나온다.

## 코드 블록별 해설

### packages/db/src/unit-of-work.ts — `run` / `#attempt` / `#finish` (L264~L414)
- **목적**: 모든 종료 경로가 관측 한 곳을 지나게 한다.
- **한 줄 해설**: 사전 거절 3종(`timeoutMs`·중첩·핸들) 뒤에 `performance.now()` 로 시작을 재고, 재시도 루프(`#attempt`)가 `{result, outcome, attempts}` 를 돌려주면 `#finish` 가 지표 보고와 느린 tx 판정을 한다. 사전 거절은 tx 가 안 열렸으므로 보고하지 않는다.
- **판단이 든 자리**: outcome 을 `Result` 의 오류 종류로 추론하지 않고 반환 지점에서 직접 적는다. fn 이 도메인 `Err(TransientError)` 를 돌려줘도 `domain_error` 로 나가게 하려는 것이다.
- **수정 포인트**: warn 필드(`usecase·outcome·duration_ms·attempts`)를 늘릴 때는 `#finish` 만 본다. SQL·파라미터·오류 메시지는 넣지 않는다(V-1 이 필드 키를 정확히 단언한다).

### 같은 파일 — `isSlowTx`, `SLOW_TX_THRESHOLD_MS` (L201)
- **목적**: 임계값 경계를 시험이 직접 보게 순수 함수로 뺐다.
- **한 줄 해설**: `elapsedMs > 1000`(엄격 초과). 정확히 1000ms 는 느리지 않다.
- **수정 포인트**: 임계값은 `SLOW_TX_THRESHOLD_MS` 상수 하나. `>=` 로 바꾸면 `slow-tx-policy.test.ts` 가 실패한다(실측 확인).

### 같은 파일 — `RETRY_REASON_BY_SQLSTATE` 와 `retried` 보고 (L99, L406)
- **목적**: 재시도 대상 판정과 지표 라벨(이유)을 한 표에 둔다.
- **한 줄 해설**: `40001`→`serialization_failure`, `40P01`→`deadlock_detected`. 재시도가 실제로 일어나기 직전에만 `retried` 를 부른다. 소진 시도(3번째)는 `retried` 가 아니라 `finished(transient)` 로 나간다.
- **수정 포인트**: 재시도 SQLSTATE 를 늘리면 이 Map 한 곳과 `TX_RETRY_REASONS` 를 같이 고친다.

### 같은 파일 — `isDriverOrigin` / `driverDetails` (L212~L241)
- **목적**: 드라이버 출신 오류의 `cause` 를 버린다.
- **한 줄 해설**: cause 고리(깊이 5)에서 `DrizzleQueryError`·문자열 `errno`·`ERR_POSTGRES_` 접두 `code` 중 하나라도 보이면 참. 참이면 `TransientError`/`PermanentError` 에 `cause` 키를 넣지 않고 `details` 에 `sqlstate`·`clientCode` 만 싣는다. 깊이 한도로 끊겼는데 `Error` 가 남아 있으면 못 본 곳에 있을 수 있으니 안전 쪽(참)이다.
- **함정**: `classifyDbError` 의 `clientCode` 는 `AppError` 의 `code` 도 집기 때문에 판정에 쓰지 않았고 별도 함수로 갈랐다. 콜백이 던진 일반 예외·장애 주입은 바인드 값이 없어 `cause` 를 유지한다.
- **구현이 임의로 정한 것 3개**: 재시도 소진 `TransientError` 도 cause 를 버림(항상 드라이버 출신), `PermanentError.details` 는 드라이버 출신일 때만(끊긴 경우 `{}`), `createApiPorts` 에 `this.log` 를 그대로 전달(`child` 없음). 되돌리는 위치는 각각 `#attempt` 소진 반환부, `driverDetails`, `root.ts` 한 줄이다.

### apps/api/src/compose/ports.ts, root.ts
- `createApiPorts` deps 에 `log: Logger` 를 추가하고 `new PostgresUnitOfWork(pool, clock, { log })` 로 꽂는다. `root.ts` 는 호출부에서 `log: this.log` 를 넘긴다. `metrics` 는 일부러 안 꽂는다(8-11).

### modules/identity/.../issue-anonymous-session.ts, touch-session.ts
- `uow.run(..., { name: "identity.issue_anonymous_session" | "identity.touch_session" })`. 이름이 없으면 `unnamed` 로 보고된다. 새 usecase 가 UoW 를 쓰면 이름을 단다.

### 시험 (바뀐 것만)
- `packages/db/test/integration/unit-of-work.test.ts`: 정화 S1~S3(센티널 문자열이 `Bun.inspect` 에 안 나옴·깊이 한도), 관측자 V-1~V-4(warn 필드·`unnamed`·재시도 계수·outcome 4종). 기존 단언 3곳(57014·R2·R4)은 `cause` 부재 + `details.sqlstate` 로 바꿨다.
- `packages/db/test/slow-tx-policy.test.ts`(신규, L2): `isSlowTx` 경계.
- `modules/events/test/integration/audit-writer.test.ts`, `packages/infra/test/integration/postgres-event-transport.test.ts`: 센티널을 바인드로 실어 DB 가 거부(23514·22P02)해도 안 새는지 확인.

### 문서
- `docs/domains/tech-debt.md`: 8-1·8-10 닫힘 표기, 새 8-11(지표 노출 이월). `docs/design/features/16-cross-cutting.md`: `TxOptions.name` 과 구현 범위 문장.

## "이제 혼자 수정하려면"
- 느린 tx 임계값 변경 → `unit-of-work.ts` 의 `SLOW_TX_THRESHOLD_MS`, 경계 시험 `slow-tx-policy.test.ts`.
- warn 에 필드 추가 → `#finish`, 그리고 `unit-of-work.test.ts` V-1 의 키 목록 단언. 값에 SQL·바인드 값을 넣지 않는다.
- 지표를 실제로 노출(TD 8-11) → `ports.ts` 의 `new PostgresUnitOfWork(pool, clock, { log })` 에 `metrics` 를 추가하고 `MetricsRegistry` 에 두 지표(재시도·종료 히스토그램)를 등록. 보고 시그니처는 `TxMetrics`.
- 정화 범위 조정 → `isDriverOrigin` 판정 세 갈래와 `#attempt` 의 `driver` 분기. 시험은 S1~S3 와 V-6 두 파일.
- 새 usecase 이름 → `uow.run` 의 `{ name }` 인자. 형식은 `<모듈>.<usecase>`.
- 시험을 돌리려면 `TEST_DATABASE_URL` 이 필요하다(통합). 구현 단계는 WSL 의 일회용 컨테이너(`pf-test-pg`, 포트 55433)를 썼고 남아 있을 수 있다. 지울 때 `wsl.exe -e docker rm -f pf-test-pg`.

## 남은 질문 (사용자가 이어서 물어보면 좋은 것)
- 바인드 값이 없는 로그 진단 손실(드라이버 메시지가 `cause` 에서 사라짐)을 SQLSTATE·clientCode 만으로 충분히 메우는지.
- TD 8-11 에서 `usecase` 라벨 카디널리티를 어떻게 묶을지(코드 상수 2곳이라 지금은 작다).
- `#finish` 에서 관측자가 던지면 run 이 reject 되는 계약(타입 문서로만 명시)을 방어 코드로 바꿀지.

## 검증 상태 (남은 것)
- L3 도달: `packages/db` 146 pass, 통합 4경로 99 pass. `bun run check` 오류 0, 의존 방향(depcruise) 위반 0.
- 미확인: `arch`·`check-cqrs`·`check-purity` 3시험은 Windows 의 `@swc/core` 네이티브 바인딩 로드 실패(변경을 치워도 재현)로 못 돌렸다 — CI 확인 필요. 통합 2건은 호스트에 `pg_dump` 가 없어 실패(환경 격차, 변경 전 비교는 안 함).
- 리뷰: 로직 결함 없음, 판정 통과. 모든 단계 리비전 1개라 "바뀐 과정" 절은 없다.

---

## 커밋 메시지 (복사해서 바로 사용 가능)
> 기존 커밋 컨벤션을 따름 (`git log` 확인 결과: 한국어, 접두사 혼용, 제목 끝에 작업 라벨, 개조식 본문). 저장소 CLAUDE.md §3 에 따라 `Authorship: G`.

```
feat: UoW 느린 트랜잭션 warn·지표 보고 경로를 더하고 드라이버 오류 cause 를 정화한다 (TD-8 8-1·8-10)

- PostgresUnitOfWork 에 선택 observers(log·metrics) 와 TxOptions.name 추가, 모든 종료 경로가 #finish 한 곳에서 지표 보고와 1000ms 초과 warn 수행
- 재시도 이유(serialization_failure·deadlock_detected)를 Map 으로 정본화하고 재시도 직전에만 retried 보고
- 드라이버 출신 오류는 cause 를 싣지 않고 details.sqlstate·clientCode 만 노출(바인드 값 누출 차단), 소진 경로 포함
- createApiPorts·root 에 Logger 배선, identity 두 usecase 에 name 지정, 지표 노출은 TD 8-11 로 이월
- 센티널 누출 시험(db·events·infra)과 isSlowTx 경계 시험 추가, 문서(tech-debt·16-cross-cutting) 갱신
- 검증: 일회용 postgres:18 위 통합 99 pass, packages/db 146 pass, biome 오류 0·tsc 통과, depcruise 위반 0
- 미검증: arch·check-cqrs·check-purity 3시험(@swc/core 네이티브 바인딩 로드 실패, 호스트 환경 격차) 은 CI 확인 필요, 통합 2건은 pg_dump 부재로 실패

Authorship: G

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
```
