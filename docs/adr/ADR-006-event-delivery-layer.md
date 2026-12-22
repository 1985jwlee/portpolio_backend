# ADR-006: 이벤트 전달 계층(Postgres 폴링에서 Redis Streams 또는 Kafka로)
- 상태: Superseded by [ADR-031](ADR-031-event-transport-streams.md)
- 날짜: 2026-11-03
- 구현: 대체된 결정이라 이 문서로 구현하는 것은 없다. 이 문서가 말한 전달 인터페이스는 S1-8에서 `packages/kernel`의 `EventTransport` 포트와 `MemoryEventTransport`·`PostgresEventTransport`(`packages/infra`)로 만들었다(2026-12-22 기준). Redis Streams 어댑터는 없다.
- 근거: 원 계획안 모순 #6, Phase 3 / 명세 Out of Scope, FR-030 / 인터뷰 R6-Q1, R9-Q1

> 이 문서는 대체됐다. 아래 본문은 2026-11-03~05 당시의 검토 기록으로 남긴다. 지금의 결정은 [ADR-031](ADR-031-event-transport-streams.md)을 본다. "결정 (잠정)" 세 항이 어디로 갔는지는 개정 이력에 적었다.

> 도입 이음새, 판단 기준, 장애 때 거동은 [ADR-024](ADR-024-redis-seam.md)에 있다. 이 ADR의 전달 인터페이스가 그곳의 `EventTransport` 포트다. 구현된 모양은 `publish(envelopes, tx)`와 `subscribe(consumer, receive)`이다(DV-020).

## 맥락
- 명세 M1은 브로커 없이 Postgres outbox 폴링/NOTIFY를 쓴다. 무료 자원에서 메모리를 가장 적게 쓰기 때문이다.
- 원 계획안은 Outbox → Kafka → 멱등 Consumer 구성이고, KataGo 워커 토픽(`game.review.requested`)과 타임딜 차감이 이를 쓴다.
- 원 계획안 Phase 3는 이미 Redis를 요구한다(Lua 원자 재고 선점). 어차피 Redis는 스택에 들어온다.
- 사용자 우려: Kafka는 무료 호스팅의 메모리 한도에서 부담이 클 수 있다.

## 결정 (잠정)
1. **M1**: Postgres outbox와 폴링/NOTIFY를 쓴다. 발행과 소비는 전달 인터페이스 뒤에 둔다. ADR-005 규약(at-least-once + 멱등)은 그대로 둔다.
2. **타임딜(Phase 3) 시점**에 아래 후보를 `deal` 버스트 부하 시험으로 비교해 판정한다([ADR-031](ADR-031-event-transport-streams.md)). 결과에 따라 이 ADR을 Accepted로 올리거나 후속 ADR로 대체한다.
3. 비교 전 기본 방향은 Redis Streams 우선 검토다. 컨테이너가 더 늘지 않는다.

## 설계 상세

### 전달 인터페이스(개념)
- 발행: outbox의 이벤트를 전달 계층에 넣는다. 반환은 "전달 계층이 받았다"까지다.
- 구독: 전달 계층은 구독 모듈의 `ReceiveMessage` usecase만 부른다. 이 usecase는 메시지를 inbox에 저장하고 ack한다(ADR-020).
- 효과 적용은 inbox에서 선점해서 한다. 그래서 전달 계층이 Postgres 폴링이든 Redis Streams든 Kafka든 소비자 코드와 inbox는 바뀌지 않는다. 정확히 한 번 효과는 inbox가 맡고, 전달 계층은 최소 한 번 전달만 맡는다.

### Redis Streams로 갈 경우의 구성(검토안)
| 필요 | Streams 기능 |
|---|---|
| 토픽 | 스트림(종류별 키) |
| 소비자 그룹 | 그룹별 읽기와 분배 |
| 전달 보장 | ack 전까지 pending으로 남음 |
| 놓친 메시지 복구 | pending 항목을 다른 소비자가 인수(claim) |
| 크기 제한 | 길이 상한으로 잘라냄 |
| 내구성 | AOF/RDB 설정에 따름 |

### 비교 후보
| 항목 | Postgres 폴링 | Redis Streams | Kafka | NATS JetStream |
|---|---|---|---|---|
| 추가 컨테이너 | 없음 | 없음(Redis가 이미 있다고 전제) | 있음 | 있음 |
| 메모리 | 측정 예정 | 측정 예정 | 측정 예정 | 측정 예정 |
| 전달 보장 | DB가 보장 | ack/pending | 오프셋/그룹 | ack |
| 내구성 | DB 수준 | 설정에 따라 유실 가능 | 로그 보존 | 설정에 따름 |
| 순서 | 대상별 | 스트림 안 | 파티션 안 | 스트림 안 |
| 증명 가치 | 낮음 | 중간 | 높음(업계 표준) | 낮음 |
| 이 저장소의 지식 | 있음 | 스킬 있음 | 스킬 있음 | 없음 |

### 판단 기준
- **메모리**: 같은 부하에서 컨테이너 상주 메모리를 재서 무료 자원 한도와 비교한다.
- **내구성**: Redis 재시작이나 유실 시나리오에서 이벤트가 사라지는지 본다. ADR-010의 "Redis 유실" 시험을 같이 쓴다.
- **복구**: 소비자가 비정상 종료한 뒤 pending이 제대로 복구되는지 본다.
- **서사**: 원 계획안은 Kafka를 쓰되 "실서비스라면 이렇게 줄인다"를 기록하라고 했다. Redis Streams를 고르면 그 서사에 더 잘 맞을 수 있다.

## 대안
- **끝까지 Postgres 폴링**: 가장 단순하지만 토픽과 멱등 Consumer 설계를 크게 다시 써야 한다.
- **처음부터 Kafka**: 원 계획안 그대로지만 무료 자원에서 메모리 부담이 크다.
- **NATS JetStream**: 가볍지만 이 저장소에 경험도 스킬도 없다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| Redis가 재고 선점과 전달을 함께 맡아 장애 영역을 공유함 | 인스턴스 분리를 검토하고 내구성 설정을 시험한다 |
| 측정 없이 취향으로 정함 | 위 기준표를 채우기 전에는 Accepted로 올리지 않는다 |

## 실서비스라면
이벤트 규모가 작으면 Redis Streams나 DB outbox로 충분하다. 팀 사이 재사용이나 장기 보존이 필요해지면 그때 Kafka를 들인다.

## 재검토 조건
위 측정이 끝나는 시점(타임딜 Phase 3, ADR-031). 순서와 내구성 요구를 Redis로 채울 수 없으면 Kafka.

## 관련 ADR
ADR-002(메모리 예산), ADR-005, ADR-009, ADR-010, ADR-024, ADR-031

## 개정 이력
- 2026-11-03: Proposed로 작성했다. 사용자 지시는 "Kafka 의 메모리 부족을 Redis 와 함께 Redis Streams 로 푸는 방안을 검토"였다.
- 2026-11-05: ADR-031로 대체했다. "결정 (잠정)" 세 항은 ADR-031이 이어받거나 바꿨다. 1항(M1은 Postgres outbox·폴링, 전달 인터페이스 뒤)은 031 결정 1·2로 그대로 갔다. 2항(Phase 3 부하 시험으로 판정)은 031 결정 3이 됐다. 3항(Redis Streams 우선 검토)은 031에서 뒤집혔다. 기본은 Postgres이고, Streams는 합격선을 채우면 소비자 단위로 채택한다. Kafka는 기각했다(031 결정 5). 본문은 당시 기록으로 남긴다. 같은 날 결정 2와 재검토 조건의 판정 시점도 처음 문구 "Phase 2 착수 전"에서 "타임딜(Phase 3) 시점"으로 고쳤다(커밋 `d24dec3`). ADR-031 맥락이 말하는 "Phase 2 착수 전 측정"은 처음 문구를 가리킨다.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 상태 줄의 긴 설명을 이 절로 옮겼다. 전달 인터페이스가 S1-8에서 `EventTransport` 포트로 구현된 사실과 그 모양(DV-020)을 머리말 주석에 적었다. 관련 ADR에 ADR-024·031을 더했다. 2차 점검에서 2026-11-05 줄에 결정 2의 판정 시점이 바뀐 사실(커밋 `d24dec3`, 첫 판 `1f174f5`는 "Phase 2 착수 전")을 더했다. 본문의 "Phase 3"과 ADR-031 맥락의 "Phase 2 착수 전"이 서로 다른 말처럼 읽혀서다.
