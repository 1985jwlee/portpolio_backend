# ADR-020: Inbox(받은 메시지를 먼저 저장하고, 선점해서 한 번만 처리한다)
- 상태: Accepted
- 날짜: 2026-11-03
- 구현: 2026-12-22 기준 아직 구현하지 않았다. `inbox_message` 표, `ReceiveMessage`, 처리 워커(`MessageRunner`)는 S3-4에서 만든다. 전달 쪽 접점인 `PostgresEventTransport`(S1-8)는 있고, 그 통합 시험은 시험 전용 inbox 표를 쓴다(DV-020, TD-9).
- 근거: 사용자 지시("outbox 및 inbox 필수") / ADR-005 개정 / 명세 FR-031 / 테이블은 [database-schema.md](../domains/database-schema.md)

## 맥락
outbox는 보내는 쪽의 원자성(쓰기와 발행)을 보장한다. 받는 쪽에도 비슷한 문제가 있다. 같은 메시지가 두 번 오거나, 처리하다 프로세스가 죽거나, 처리가 느려 전달 계층이 막힌다. 처음 설계는 소비 완료만 기록하는 `processed_event`를 두었다. 하지만 이것은 "이미 처리했는가"만 알려 줄 뿐 받은 메시지 자체를 보관하지 않고, 처리 상태, 재시도, 감사도 담지 못한다. 전달 계층이 Postgres 폴링에서 Redis Streams나 Kafka로 바뀌어도(ADR-006, ADR-031) 받는 쪽 규약은 그대로여야 한다. 외부 입력(Phase 5 결제 웹훅)에도 같은 문제가 있다.

## 결정
- 이벤트나 외부 메시지를 받는 모듈은 자기 스키마에 `inbox_message` 테이블을 둔다(모듈 소유, ADR-001·017).
- **수신(receive)과 처리(process)를 나눈다.**
  1. 수신: 메시지를 inbox에 저장하고 바로 확인(ack)한다. 같은 메시지 id는 유일 키로 걸러 낸다.
  2. 처리: 처리 워커가 inbox에서 메시지를 선점(ADR-021)해 효과를 적용한다. **효과와 처리 완료 표시는 같은 트랜잭션**에서 기록한다.
- 전달 계층은 구독 모듈의 `ReceiveMessage` usecase만 부른다. 전달 계층 구현이 바뀌어도 이 접점은 그대로다.
- 예전의 `events.processed_event`는 inbox로 대체한다.

## 설계 상세

### 테이블 형태(모듈마다 같은 모양)
| 컬럼 | 설명 |
|---|---|
| `consumer` | 이 메시지를 처리하는 소비자 이름. 같은 메시지를 여러 소비자가 받을 수 있다 |
| `message_id` | uuid. 받은 메시지의 식별자이고 outbox 이벤트 id와 같다 |
| `source` | 발신 모듈이나 외부 출처 |
| `type` | 메시지 종류 |
| `schema_version`, `occurred_at`, `aggregate_type`, `aggregate_version` | 봉투 메타를 outbox와 같은 값으로 복사한다. Upcaster 판정과 프로젝터의 `version` 반영에 쓴다 |
| `aggregate_id` | 집합체별 선두 규칙에 쓴다. 재시도 중인 앞 이벤트가 같은 집합체의 뒤 이벤트를 막는다 |
| `trace_id`, `owner_key` | 봉투에서 복사한다. `trace_step`(received/processed) 기록과 행위자 반영에 쓴다 |
| `seq` | 발신 쪽 순번(읽기 모델의 순서 검사에 사용) |
| `payload` | jsonb |
| `status` | `received` / `processing` / `processed` / `dead` |
| `attempts`, `next_attempt_at` | 재시도 |
| `claim_token`, `claimed_by`, `lease_until` | 선점 정보(ADR-021) |
| `last_error` | 마지막 실패 사유(길이 제한) |
| `received_at`, `processed_at` | |
| 키 | PK (`consumer`, `message_id`). `(consumer, aggregate_id, seq)` 부분 인덱스(`status IN ('received','processing')`)를 둔다 |

컬럼의 정본은 database-schema.md §4-5다.

### 수신에서 처리까지
```mermaid
sequenceDiagram
    participant X as 전달 계층
    participant R as ReceiveMessage
    participant I as inbox_message
    participant P as 처리 워커
    participant M as 읽기 모델 등 효과

    X->>R: 메시지 전달
    R->>I: INSERT 충돌 시 무시 (중복 차단)
    R-->>X: ack (저장 완료)
    P->>I: 선점: received에서 processing으로 조건부 갱신
    P->>M: 효과 적용 (순번 검사 포함)
    P->>I: 같은 트랜잭션: processing에서 processed로 (claim_token 일치 조건)
```
- 받는 쪽 응답은 저장까지다. 처리가 느려도 전달 계층은 막히지 않는다.
- 저장과 같은 트랜잭션에서 `pg_notify('inbox_new', consumer)`로 처리 워커를 깨운다. 신호는 커밋될 때 전달되고 롤백되면 사라진다. 지금 `PostgresEventTransport`가 이 신호를 보내고, 구독자의 `receive`를 호출자 트랜잭션 안에서 부른다(DV-020). 호출자는 디스패처이고, 이 트랜잭션은 outbox를 `published`로 바꾸는 트랜잭션과 따로 커밋된다(F13 §3.1의 T3와 T4, ADR-005).
- 처리에 실패하면 상한까지 `received`로 되돌리고(`attempts` 증가, 백오프), 넘으면 `dead`다.
- 처리 중에 프로세스가 죽으면 회수 작업이 `lease_until`이 지난 `processing` 행을 `received`로 되돌린다(ADR-021). 그래서 효과 적용은 멱등이어야 한다(순번 검사나 자연 키).

### outbox와 inbox의 대칭
| | outbox (보내는 쪽) | inbox (받는 쪽) |
|---|---|---|
| 목적 | 쓰기와 발행을 원자적으로 | 수신과 효과를 정확히 한 번 |
| 기록 시점 | 도메인 쓰기와 **같은 트랜잭션** | 받는 즉시 저장, 완료 표시는 효과와 **같은 트랜잭션** |
| 중복 방지 | 이벤트 id 생성 | PK 충돌 |
| 상태 | `new` → `processing` → `published` / `dead` | `received` → `processing` → `processed` / `dead` |
| 재시도 | 디스패처 | 처리 워커 |

### 소비자 목록(M1)
| 소비자 | 모듈 | 하는 일 |
|---|---|---|
| `guestbook-projector` | guestbook | 글·반응 이벤트로 읽기 모델 갱신 |
| `realtime-broadcaster` | realtime | 변경을 `change_log`에 기록하고 접속자에게 브로드캐스트 |
| (inbox 소비자 아님) | events | 흐름 단계 기록은 소비자가 하지 않는다. `OutboxWriter.append`, 디스패처, 러너의 내부 훅(`TraceRecorder`)이 한다(design/05 §2.1) |

### 외부 입력
Phase 5의 PG 웹훅은 `source`가 외부인 메시지로 같은 inbox에 저장한다. 웹훅 본문의 서명 검증은 수신 usecase의 첫 단계다. 서명이 틀리면 저장하지 않는다. 외부 메시지 id가 유일 키가 된다.

### 보관
`processed`는 7일 뒤 지운다(ADR-008·017). `dead`는 30일, 1만 건이 상한이다(ADR-023). 정리 작업은 배치 크기를 제한한다.

## 대안과 기각 이유
- **`processed_event` 키 기록만**: 중복은 막지만 메시지를 보관하지 않아 재처리, 감사, 수신과 처리의 분리를 할 수 없다.
- **받는 즉시 처리(동기)**: 단순하지만 처리 지연이 전달 계층을 막고, 실패하면 재전달에 기대야 한다.
- **전달 계층(Kafka/Streams)의 오프셋이나 ack에만 기댐**: 계층마다 의미가 달라서 계층을 바꿀 때 정확히 한 번 보장이 흔들린다. inbox는 전달 계층과 상관없다.

## 결과
- 얻는 것: 전달 계층과 무관하게 효과가 정확히 한 번 난다. 수신과 처리가 나뉘고, 감사와 재처리를 할 수 있고, 외부 입력에도 같은 규약을 다시 쓴다.
- 치르는 것: 모듈마다 inbox 테이블과 처리 워커가 필요하고, 보관 비용이 들고, 지연이 한 단계 늘어난다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 수신과 처리 사이 지연이 쌓임 | `inbox_depth`, `inbox_oldest_age_seconds` 지표와 경보 |
| 처리 중 죽어 `processing`에 묶임 | 임대 만료 회수(ADR-021) |
| 효과가 멱등이 아님 | 순번 검사나 자연 키 설계를 리뷰 항목으로 두고, 중복 주입 시험을 한다 |
| 독 메시지가 계속 실패함 | 상한을 넘으면 `dead`로 격리 |
| inbox가 끝없이 늘어남 | 7일 정리 작업 |

## 검증 방법
| 시나리오 | 기대 |
|---|---|
| 같은 메시지를 두 번 받음 | inbox 한 행, 효과 한 번 |
| 처리 중 워커를 강제 종료 | 임대 만료 뒤 다시 처리, 효과 한 번 |
| 처리 실패가 반복됨 | 상한 뒤 `dead`, 다음 메시지는 진행 |
| 순서가 뒤집힌 두 메시지 | 읽기 모델은 최신 순번 기준 |
| 전달 계층 교체(Postgres → Streams) | 소비자 코드와 inbox는 그대로 |

AC-003(같은 이벤트를 다시 전달해도 효과 1회)은 S3-4의 완료 기준이다.

## 실서비스라면
같다. 처리량이 크면 inbox를 파티셔닝하거나 처리 워커를 늘린다.

## 재검토 조건
수신 지연이 체감 한계를 넘거나 inbox 쓰기가 병목이 될 때(수신과 처리를 합치는 최적화를 검토한다).

## 관련 ADR
ADR-005, ADR-006(ADR-031로 대체), ADR-018, ADR-019, ADR-021, ADR-023, ADR-031

## 개정 이력
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 내용상 바꾼 것은 다음과 같다. 테이블 형태에 database-schema.md §4-5의 봉투 메타 컬럼(`schema_version`·`occurred_at`·`aggregate_type`·`aggregate_version`·`aggregate_id`·`trace_id`·`owner_key`)과 부분 인덱스를 더하고, `message_id` 칸의 "유일 키(소비자 구분이 필요하면 복합)" 설명을 PK (`consumer`, `message_id`)와 맞췄다. 수신 흐름에 `inbox_new` 신호와 S1-8 `PostgresEventTransport`의 동작(DV-020)을 적었다. 관련 ADR에 ADR-023·031을 더했다. 2차 점검에서 수신 트랜잭션(T3)과 발행완료 트랜잭션(T4)이 다르다는 것을 수신 흐름에 적어 ADR-005·031과 맞췄고(F13 §3.1), 관련 ADR의 ADR-006에 대체됐다는 표시를 붙였다.
