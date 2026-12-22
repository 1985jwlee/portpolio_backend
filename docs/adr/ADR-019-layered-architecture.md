# ADR-019: 모듈 내부 구조(domain, service, usecase, 의존 방향은 usecase → service → domain)
- 상태: Accepted
- 날짜: 2026-11-03
- 구현: 2026-12-22 기준 구현했다. `modules/identity`(S2)가 이 구조를 따르고, 계층 방향은 S1-5의 경계 검사(B1·B2 dependency-cruiser, B3 `check-cqrs`, 시간·난수와 B11 `check-purity`)가 CI에서 지킨다. 수신 메시지를 처리하는 `usecase/event/`는 아직 없고 S3-4에서 처음 생긴다.
- 근거: 사용자 지시 / 인터뷰 R10-Q2 / 모듈 경계는 ADR-001, 읽기/쓰기 분리는 ADR-018

## 맥락
ADR-001은 모듈 사이의 경계를 정했다. 이 ADR은 모듈 안의 구조를 정한다. CQRS(ADR-018)의 명령과 조회는 코드에서 한 건씩 눈에 보여야 한다. 트랜잭션 경계(outbox 기록과 같은 트랜잭션)는 한 곳에서 일관되게 열려야 한다. 비즈니스 규칙은 DB나 HTTP 없이 시험할 수 있어야 한다.

## 결정
모듈은 세 계층에 포트/어댑터를 더해 나눈다. **의존은 usecase → service → domain 한 방향이다.**

| 계층 | 담는 것 | 할 수 있는 일 | 할 수 없는 일 |
|---|---|---|---|
| `domain` | 엔티티, 값 객체, 불변식, 도메인 이벤트 정의, 상태 전이 규칙 | 자기 데이터로 규칙 검증, 이벤트 생성 | I/O, 시간·난수 직접 호출, 프레임워크 임포트 |
| `service` | 여러 엔티티에 걸친 순수 도메인 규칙(도메인 서비스) | domain만 사용 | I/O, usecase 호출 |
| `usecase` | 명령이나 조회 한 건의 응용 로직, 트랜잭션 경계, 인가 확인 순서, 포트 호출 | service, domain, 포트(인터페이스) 사용 | SQL·HTTP 직접 작성 |
| `port` | 저장소, outbox, inbox, 시계, 식별자 생성 같은 인터페이스 | usecase가 정의한다 | 구현 |
| `adapter` | 포트 구현(Postgres 등), 외부 연동 | 포트를 구현 | 규칙 판단 |

여러 모듈이 같이 쓰는 포트(`Clock`, `IdGenerator`, `AuditWriter`, `IdempotencyStore`, `EventTransport` 등)는 `@pf/kernel`의 `ports/`에 두고, 모듈 고유의 포트만 `src/port/`에 둔다.

엔트리포인트(`apps/*`)의 HTTP/WebSocket 핸들러는 얇게 둔다. 입력을 검증하고, usecase를 부르고, 응답으로 바꾸는 것까지만 한다. 규칙은 담지 않는다.

## 설계 상세

### 디렉토리
```
modules/<name>/
  domain/            엔티티 · 값 객체 · 도메인 이벤트 · 불변식
  service/           도메인 서비스 (순수)
  usecase/
    command/         명령 한 건 = 파일 한 개 (예: post-entry, add-reaction, hide-entry)
    query/           조회 한 건 = 파일 한 개 (예: list-entries, get-report-queue)
    event/           수신 메시지 처리 (프로젝터, 소비자). 사실상 명령의 한 종류
  port/              인터페이스 (repository, outbox, inbox, clock, id)
  adapter/           포트 구현 (postgres …)
  index              모듈 공개 API
```
실제 소스는 `modules/<name>/src/` 아래에 있다. `modules/identity/src`가 이 모양이다(`domain/`, `service/`, `usecase/command/`, `usecase/query/`, `port/`, `adapter/postgres/`·`adapter/crypto/`·`adapter/github/`, `index.ts`). usecase 여러 개가 같이 쓰는 작은 도우미(`capture-app-error.ts`, `cookie-spec.ts`)는 `usecase/` 바로 아래에 둔다.

### 의존 방향
```mermaid
flowchart LR
    Ep["엔트리포인트<br>핸들러"] -->|"호출"| Uc["usecase"]
    Uc -->|"호출"| Sv["service"]
    Uc -->|"사용"| Dm["domain"]
    Sv -->|"사용"| Dm
    Uc -->|"정의한 인터페이스"| Pt["port"]
    Ad["adapter"] -.->|"구현"| Pt
    Ep -.->|"조립 시 주입"| Ad
```
- `adapter`가 `port`를 구현하고, 조립은 엔트리포인트의 합성 루트(`apps/*/src/compose/**`)에서 한다. 의존 역전이라 usecase는 adapter를 모른다.
- 역방향 임포트(domain → service 등)는 CI 경계 검사로 막는다. B1(`B1-domain`·`B1-service`·`B1-port`·`B1-usecase`)과 B6(어댑터 임포트는 조립과 같은 모듈의 adapter 안에서만)이 dependency-cruiser 규칙이다(design/01 §5, ADR-001).

### 명령 usecase의 표준 형태
1. 입력과 호출자(세션/사용자)를 받고 인가를 확인한다.
2. 트랜잭션을 연다. 작업 단위는 `@pf/db`의 `UnitOfWork.run(fn, opts)`이고 결과를 `Result`로 돌려준다.
3. 쓰기 모델을 읽고, domain/service로 규칙을 적용해 새 상태와 도메인 이벤트를 얻는다.
4. 상태를 저장하고 outbox에 이벤트를 기록한다. 둘은 같은 트랜잭션이다.
5. 커밋하고 결과(식별자, 생성된 뷰, 추적 id)를 돌려준다.

도메인 이벤트는 domain이 값으로 돌려주고, outbox에 쓰는 일은 usecase가 포트로 한다. 그래서 domain은 인프라를 모른다.

구현하면서 정해진 것이 둘 있다.
- `UnitOfWork`에는 앰비언트 트랜잭션이 없다. 그래서 쓰기 포트 메서드는 첫 인자로 `tx`(`TxContext`)를 받는다(DV-038, DV-042). 한 문장짜리 쓰기도 시도마다 `uow.run`으로 감싼다(ADR-025).
- 포트 메서드 이름에 `insert`·`update`·`delete`를 쓰지 않는다. B11-write가 객체를 가리지 않고 이 이름의 호출을 막기 때문이다. `identity`의 세션 저장 포트는 `add`를 쓴다(DV-040).

outbox는 아직 없다(S3-2). 지금 `identity`의 명령은 같은 자리에서 감사 기록(`AuditWriter.record(tx, …)`)을 같은 트랜잭션에 넣는다.

### 조회 usecase의 표준 형태
읽기 모델 포트만 불러 DTO를 돌려준다. 쓰기 모델 포트를 주입받지 않는다(구조로 금지, ADR-018의 B3). 트랜잭션도 필요 없다.

### 이벤트 처리 usecase (`usecase/event/`)
수신 메시지 한 건이 usecase 하나다. inbox에서 선점하고(ADR-021), 효과를 적용하고(읽기 모델 갱신 등), inbox 처리 완료를 같은 트랜잭션에서 기록한다(ADR-020).

### 모듈 간 호출
다른 모듈의 `domain`, `adapter`, 테이블을 직접 참조하지 않는다. 이벤트로 알리는 것이 기본이고, 동기 호출은 세션 확인처럼 꼭 필요한 곳에만 쓴다.

ADR-052 이후로는 다른 모듈과 엔트리포인트의 비조립 코드가 그 모듈의 계약 패키지 `@pf/<m>-contract`(이벤트 스키마, DTO, 공개 usecase 포트, 오류 코드)에만 의존한다. 구현 패키지 `@pf/<m>`(`index`)는 `apps/*/src/compose/**`에서만 임포트한다(B4, B13). 모듈은 `identity`를 직접 부르지 않고, 엔트리포인트가 푼 `ActorContext`를 받는다(B14). 다만 `ActorContext` 타입은 아직 없다(ADR-052 구현 현황, `packages/kernel/src/ports/use-case.ts`). 지금 막혀 있는 것은 B14가 보는 임포트뿐이다.

### 시험 전략
| 계층 | 시험 | 의존 |
|---|---|---|
| domain, service | 단위 시험 (순수, 빠름) | 없음 |
| usecase | 포트를 가짜(메모리 구현)로 바꿔 시험 | 가짜 포트 |
| adapter | 실제 Postgres로 통합 시험 | DB 컨테이너 |
| 엔트리포인트 | E2E | 전체 |

`identity`에서는 `test/unit/`이 앞의 두 줄, `test/integration/`이 adapter 줄에 해당한다. 메모리 구현과 Postgres 어댑터는 같은 계약 스위트(`test/support/session-store-contract.ts`)를 돈다.

## 대안과 기각 이유
- **service를 응용 계층으로 두고 usecase를 그 안의 동작으로 보는 방식**: 용어는 익숙하다. 하지만 CQRS의 명령/조회가 usecase 한 건씩에 대응하는 구조가 흐려지고, 트랜잭션 경계가 service의 여러 메서드로 흩어진다.
- **계층 없는 평면 구조**: 작은 프로젝트에서는 빠르지만 규칙과 I/O가 섞여 시험 비용이 커진다.
- **헥사고날 용어 전체 채택(inbound/outbound 포트 분리)**: 이 규모에서는 과하다. 포트는 outbound만 명시한다.

## 결과
- 얻는 것: 명령과 조회가 파일 단위로 보인다. 규칙을 I/O 없이 시험할 수 있다. 트랜잭션과 outbox 기록 위치가 한 곳이다.
- 치르는 것: 작은 기능에도 파일이 늘고, 포트와 어댑터를 배선해야 한다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 규칙이 핸들러나 어댑터로 샌다 | 경계 검사, 리뷰 항목 "규칙이 domain/service에 있는가" |
| service가 빈 껍데기가 된다 | 여러 엔티티에 걸치지 않는 규칙은 domain에 둔다. service는 필요할 때만 만든다 |
| usecase가 비대해진다 | usecase 하나는 명령이나 조회 하나다. 길어지면 규칙을 service로 옮긴다 |
| 가짜 포트와 실제 어댑터가 어긋난다 | 같은 포트 계약 시험을 둘이 함께 돈다(`identity`의 세션 저장소 계약 스위트) |

## 검증 방법
- CI 의존 방향 검사: 역방향 임포트가 있으면 `bun run arch`가 실패한다(B1·B6, 규칙별 위반·통과 픽스처는 `scripts/fixtures/arch/`).
- `usecase/query`가 쓰기 포트를 임포트하지 않는다(`check-cqrs`의 `B3-query-write`).
- domain/service는 I/O 모듈(`node:*`, `bun`, `@pf/db`, 드라이버)을 임포트하지 않고(B2), 시간·난수를 직접 부르지 않는다(`check-purity`의 `B2-time-random`). 그래서 이 계층 시험은 DB 없이 돈다.

## 실서비스라면
같다. 모듈이 서비스로 갈라지면 계약 패키지(`@pf/<m>-contract`)가 서비스 경계가 된다.

## 재검토 조건
대부분의 모듈에서 service 계층이 비어 있을 때(두 계층으로 줄이는 것을 검토한다).

## 관련 ADR
ADR-001, ADR-005, ADR-018, ADR-020, ADR-021, ADR-025, ADR-052

## 개정 이력
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 내용상 바꾼 것은 다음과 같다. 공용 포트가 `@pf/kernel`에 있다는 것을 결정 절에 적었다. 디렉토리를 "제안"에서 `identity`의 실제 모양으로 고쳤다. 명령 usecase에 `tx` 첫 인자(DV-038, DV-042)와 포트 메서드 이름 제약(DV-040)을 더했다. 모듈 간 호출을 ADR-052의 계약 패키지 규칙(B4·B13·B14)으로 고쳤다. 실서비스라면 절의 서비스 경계를 `index`에서 계약 패키지로 바꿨다(ADR-052 결정 1). 검증 방법을 실제 검사 규칙 이름으로 고쳤다. 2차 점검에서 모듈 간 호출 절에 `ActorContext` 타입이 아직 없다는 것을 적어 ADR-052 구현 현황과 맞췄다.
