# ADR-005: Transactional Outbox(쓰기와 이벤트는 한 트랜잭션, 수신 쪽은 Inbox)
- 상태: Accepted
- 날짜: 2026-11-03
- 구현: 2026-12-22 기준 아직 구현하지 않았다. `events.outbox_event` 표와 디스패처는 S3-2·S3-3에서 만든다. 디스패처가 쓸 전달 포트 `EventTransport`와 `PostgresEventTransport`(`packages/infra`)는 S1-8에서 먼저 만들었다.
- 근거: 원 계획안 모순 #11, Phase 3 / 명세 FR-020·021·030~032·040, AC-001~003 / 사용자 지시("outbox 및 inbox 필수")

## 맥락
상태를 DB에 쓰는 일과 이벤트를 발행하는 일은 따로 실패할 수 있다. 저장은 됐는데 발행이 빠지거나, 그 반대가 생긴다. 받는 쪽은 재시작이나 재전달 때문에 같은 메시지를 두 번 받을 수 있다. 이 문제를 풀어야 이벤트 시각화가 보기 좋은 그림에 그치지 않고 정합성의 증거가 된다. 이 ADR은 보내는 쪽(outbox)을 정한다. 받는 쪽(inbox)은 [ADR-020](ADR-020-inbox.md)이, 선점 규약은 [ADR-021](ADR-021-concurrency-control.md)이 정한다.

## 결정
- 명령 usecase는 도메인 쓰기와 outbox 기록을 **한 DB 트랜잭션**에 넣는다(ADR-019).
- 디스패처가 outbox를 읽어 구독 모듈의 `ReceiveMessage`로 넘긴다. 전달은 최소 한 번(at-least-once)이다.
- 받는 쪽은 메시지를 inbox에 저장한 뒤 선점해서 처리한다. 그래서 효과는 정확히 한 번만 난다(ADR-020).
- 실패하면 상한까지 재시도하고, 그래도 안 되면 `dead`로 격리해 지표와 시각화에 드러낸다.
- 전달 계층(ADR-006, 지금은 ADR-031)이 무엇이든 이 규약은 바뀌지 않는다.

## 설계 상세

### outbox 테이블 (`events.outbox_event`)
| 컬럼 | 의미 |
|---|---|
| `id` | 이벤트 식별자(전역 유일). 받는 쪽 inbox의 `message_id`가 된다 |
| `seq` | 전역 단조 증가 순번. 읽기 모델의 순서 검사와 대상별 순서에 쓴다 |
| `aggregate_type`, `aggregate_id` | 어떤 대상의 이벤트인지 |
| `type`, `payload` | 이벤트 종류와 내용(스키마 정본은 `packages/protocol`) |
| `schema_version`, `occurred_at`, `aggregate_version` | 봉투 메타. 소비자가 Upcaster 판정과 `version` 반영에 쓴다 |
| `trace_id`, `owner_key` | 흐름 추적 묶음과 소유자(시각화). `owner_key`는 내부 행위자 키다 |
| `status` | `new` / `processing` / `published` / `dead` |
| `claim_token`, `claimed_by`, `lease_until` | 선점 정보(ADR-021) |
| `attempts`, `next_attempt_at`, `last_error` | 재시도 |
| `created_at`, `published_at` | |

> 상태 이름: 예전 문서의 `pending`은 `new`로 바꿨다. 선점 중인 상태는 `processing`이라 부른다. 보상 같은 비즈니스 상태 `PENDING`과 헷갈리지 않게 하려는 것이다(ADR-021).

### 디스패처 동작
1. 활성 인스턴스는 동시에 하나뿐이다(어드바이저리 락 보유, ADR-021). 그래서 `seq` 순서가 곧 전달 순서다.
2. 대기 중인 이벤트를 `FOR UPDATE SKIP LOCKED`로 골라 `processing`으로 선점한다. 이때 토큰을 발급하고 임대를 건다.
3. 구독 모듈의 `ReceiveMessage`에 넘긴다. inbox 저장이 확인되면 토큰 일치 조건으로 `published`로 바꾼다.
4. 실패하면 `new`로 되돌리고 `attempts`를 올린 뒤 지수 백오프로 `next_attempt_at`을 정한다. 상한을 넘으면 `dead`다.
5. 깨우기는 `NOTIFY`로 바로 처리하고, 신호를 놓쳐도 괜찮도록 주기적 폴링을 안전망으로 함께 둔다.
6. 디스패처가 죽으면 임대가 끝난 뒤 다른 인스턴스가 락을 얻어 회수하고 이어서 처리한다.

전달 단계는 `packages/kernel`의 `EventTransport` 포트 뒤에 있다(ADR-024). S1-8에서 만든 `PostgresEventTransport`는 `publish(envelopes, tx)`로 받은 봉투를 호출자 트랜잭션 안에서 구독자의 `receive`에 넘기고, 같은 트랜잭션에서 `pg_notify('inbox_new', consumer)`를 보낸다. 여기서 넘기는 트랜잭션은 디스패처가 연 수신 트랜잭션(F13 §3.1의 T3)이다. 3단계의 `published` 표시는 수신 트랜잭션이 커밋된 뒤 별도 트랜잭션(T4)에서 한다. 둘 사이에서 디스패처가 죽으면 임대가 끝난 뒤 다시 전달되고, inbox PK가 중복을 흡수한다. 디스패처(S3-3)가 아직 없어서 이 분리는 설계로만 정해져 있다. 이 어댑터는 표를 소유하지 않는다. outbox 읽기는 디스패처(S3-3)가, inbox 쓰기는 구독 모듈의 `ReceiveMessage`(S3-4)가 맡는다(DV-020).

### 전달 흐름
```mermaid
sequenceDiagram
    participant U as 명령 usecase
    participant D as postgres
    participant P as 디스패처
    participant S as 구독 모듈 ReceiveMessage
    participant I as inbox_message

    U->>D: 한 트랜잭션: 도메인 쓰기 + outbox 기록 (status new)
    P->>D: 선점: new에서 processing으로 (토큰, 임대)
    P->>S: 메시지 전달
    S->>I: INSERT 충돌 시 무시
    S-->>P: 저장 확인
    P->>D: 토큰 일치 조건으로 published
```
- 전달은 최소 한 번이다. 디스패처가 `published`로 표시하기 전에 죽으면 같은 이벤트가 다시 간다. 이 중복은 inbox의 PK가 흡수한다.

### 순서
같은 `aggregate_id` 안의 순서는 `seq`로 보장한다(활성 디스패처가 하나라는 전제). 서로 다른 대상 사이의 전역 순서는 보장하지 않는다. 읽기 모델은 자기 행이 마지막으로 반영한 `seq`보다 작은 이벤트를 무시한다(ADR-018).

이 보장에는 두 가지가 더 필요하다([F13 §3.3](../design/features/13-events-pipeline.md)).
- 선점은 같은 집합체에 아직 발행되지 않은 앞 이벤트가 있으면 뒤 이벤트를 가져가지 않는다(선두 규칙). `dead`는 뒤를 막지 않는다.
- 쓰는 쪽은 이벤트를 append하기 전에 그 집합체의 행 잠금을 잡는다. 그래야 같은 집합체 안에서 `seq` 순서와 커밋 순서가 같아진다. `seq`는 비교용 값이라 구멍이 있어도 된다.

### 단계 추적
이벤트가 작성, outbox, 전달, 수신, 처리를 지날 때마다 `events.trace_step`에 단계를 추가 전용으로 남긴다. 시각화(FR-040·041)가 이 기록을 쓰고, 7일 뒤 지운다(ADR-008).

## 대안과 기각 이유
- **저장 후 바로 발행(이중 쓰기)**: 부분 실패가 나면 영구히 어긋난다.
- **분산 트랜잭션(2PC)**: 운영이 너무 복잡하고, 지원하지 않는 전달 계층이 많다.
- **로그 기반 변경 수집(CDC)**: 정확하지만 구성 요소가 늘어 무료 자원에서는 부담이다. 폴링으로 시작한다.
- **예전 설계(소비자 키만 남기는 `processed_event`)**: 중복은 막지만 받은 메시지를 보관하지 않아서 재처리, 감사, 수신과 처리의 분리를 할 수 없다. inbox로 바꿨다.

## 결과
- 얻는 것: 원자성과 멱등을 인수 기준(AC-002·003)으로 증명할 수 있다. 전달 계층과 상관없이 효과가 정확히 한 번 난다.
- 치르는 것: 결과적 일관성(전파 지연), outbox 정리 작업, 선점과 회수 구현이 따라온다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 폴링 지연으로 시각화가 굼뜸 | `NOTIFY`로 깨우고 폴링은 안전망으로만 쓴다 |
| outbox가 끝없이 늘어남 | `published`는 7일 뒤 정리한다(배치 크기 제한) |
| 계속 실패하는 독 메시지가 뒤를 막음 | 상한을 넘으면 `dead`로 격리하고 다음 이벤트로 넘어간다 |
| 디스패처가 둘 동시에 활성 | 어드바이저리 락과 토큰 완료 조건 |
| 디스패처 하나가 병목 | 측정한 뒤 대상 단위 락으로 병렬화한다(재검토 조건) |

## 검증 방법
- AC-002: 도메인 쓰기와 outbox 기록 중 하나를 실패시키면 둘 다 남지 않는다(S3-2).
- AC-003: 같은 이벤트를 두 번 전달해도 효과는 한 번이다(S3-4).
- 디스패처를 강제로 죽였다가 다시 띄워도 유실과 중복 효과가 없다.
- 선점 동시성 시험: ADR-021 시험표. S0-4(G4) 스파이크에서 `SKIP LOCKED` 선점(1000행, 워커 8개, 중복 0·누락 0)과 임대 만료 뒤 늦은 완료 거절(0행)은 확인했다(`spikes/g4-g10-db`). 실제 outbox 표로 하는 시험은 S3-3(AC-015)에서 한다.

## 실서비스라면
같다. 발행 지연이 문제가 되면 폴링 대신 CDC(로그 기반)를 쓴다.

## 재검토 조건
전달 지연이 사용자가 느끼는 한계를 넘을 때. 활성 디스패처 하나가 처리량 병목이 될 때.

## 관련 ADR
ADR-006(전달 계층, ADR-031로 대체됨), ADR-008(보관), ADR-010(재고), ADR-018(CQRS), ADR-019(계층), ADR-020(inbox), ADR-021(동시성), ADR-024(`EventTransport` 포트), ADR-031(전달 계층)

## 개정 이력
- 2026-11-03: inbox를 ADR-020으로 떼어 내 확정하고, 선점 규약을 ADR-021로 모았다.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. S1-8에서 만든 `EventTransport`·`PostgresEventTransport`의 동작(DV-020)을 디스패처 동작 절에 적었다. 순서 절에 F13 §3.3의 선두 규칙과 쓰는 쪽 잠금 의무를 더했다. 검증 방법에 S0-4(G4) 스파이크 결과를 적었다. 관련 ADR에 ADR-024·031을 더했다. 2차 점검에서 `PostgresEventTransport`가 받는 트랜잭션이 수신 tx(F13 §3.1 T3)이고 `published` 표시(T4)와는 다른 트랜잭션이라는 것을 디스패처 동작 절에 적었다. ADR-031의 "디스패처 트랜잭션" 표현이 T4와 같은 트랜잭션으로 읽힐 수 있어서다(F13 §3.1·EV-02 시퀀스, `postgres-event-transport.ts`).
