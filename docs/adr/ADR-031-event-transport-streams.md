# ADR-031: 이벤트 전달 계층은 Postgres를 정본으로 두고, Redis Streams는 Phase 3에서 소비자 단위로 판정
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 `EventTransport` 포트와 `PostgresEventTransport`(호출자가 넘긴 트랜잭션 안에서 구독자 `receive` 호출 + `NOTIFY`)만 S1-8에서 만들었다. outbox·inbox 표와 디스패처는 S3에서 만들고, 소비자 단위 `transport` 설정·Streams 어댑터·`TransportReconciler`·Redis는 Phase 3 판정 전이라 없다.
- 근거: ADR-006(이 ADR로 대체) / ADR-024(Redis 이음새) / ADR-010(Redis는 파생) / 사용자 지시("Kafka의 메모리 부족을 Redis Streams로 푸는 방안 검토")
- 관련 문서: [phases/00 §4~5](../design/phases/00-platform-evolution.md)

## 맥락
ADR-006은 "Phase 2 착수 전 측정"을 요구했다. 그런데 Phase 2의 소비자(KataGo 분석)는 DB 선점 큐로 충분하다. Redis가 실제로 필요한 곳은 Phase 3(재고 Lua)이고, 전달 계층이 부하를 받는 지점도 타임딜 버스트다. 또 Streams는 내구성이 설정에 달려 있다. AOF `everysec`이면 최대 1초 정도 분량을 잃을 수 있다(공식 문서에서 본 것을 기억으로 적었다. 구현할 때 다시 확인한다). 그래서 정본이 될 수 없다.

## 결정
1. **정본은 Postgres outbox + inbox다.** 모든 이벤트는 같은 트랜잭션에서 먼저 outbox에 기록된다(ADR-005).
2. `EventTransport` 어댑터는 소비자 단위로 고른다(`transport: postgres | streams`, 기본값 `postgres`). 같은 이벤트가 소비자마다 다른 경로를 탈 수 있다.
3. **Streams 채택 판정은 Phase 3의 `deal` 버스트 부하 시험으로 미룬다.** Phase 1~2는 Postgres만 쓴다.
4. 채택하면 `TransportReconciler`로 Redis 유실을 복구한다(outbox가 정본이다). Streams는 측정 합격선에 못 미칠 때만 채택하고, 기본은 Postgres 폴링이다(U9 확정 2026-11-05). 합격 기준을 채우지 못하면 Postgres를 유지하고 Streams 어댑터는 포트 뒤에 남겨 둔다.
5. Kafka는 기각한다(재검토 조건은 phases/00 §4.7).
6. Redis는 Phase 3에 단일 인스턴스 하나로 들인다. 용도는 키 접두사 `pf:stock:`·`pf:evt:`·`pf:rl:`로 나누고, `noeviction`으로 두며, 스트림이 아닌 키에는 모두 TTL을 건다. `redis-stock`/`redis-stream`으로 컨테이너·접속을 나누는 것은 장애 영역을 나눠야 할 트리거가 측정되면 Phase 4에서 다시 본다(P0 D6).
7. Phase 2의 분석 큐는 Postgres inbox 선점이다. 큐 작업은 ledger의 `reward.pending_created`를 소비해서 만든다(P0 D23·§8.3).

## 설계 상세
- 스트림 키는 `pf:evt:<module>`이고, 소비자 그룹 이름은 inbox 소비자 이름과 같다.
- 수신은 `XREADGROUP` → `ReceiveMessage`(inbox 저장) → `XACK` 순서다. 회수는 `XAUTOCLAIM`(유휴 60초 제안), 트림은 `MAXLEN ~ 50,000`(제안)이다.
- 역압: 고수위에 닿으면 `XADD`를 멈춘다. 그동안 outbox가 버퍼 노릇을 한다.
- 무중단 전환은 그림자 발행 → 소비자 단위 전환 순서로 하고, 롤백은 설정만 되돌리면 된다.
- 측정 계획과 합격 기준은 phases/00 §4.6에 있다. 처리량과 종단 지연, Redis RSS ≤ 256MiB, `kill -9` 뒤 누락 0, 소비자 복구, DB 부하를 본다.

지금 있는 `PostgresEventTransport`는 표를 소유하지 않는다. outbox 읽기는 디스패처(S3-3), inbox 쓰기는 구독 모듈의 `ReceiveMessage`(S3-4)가 맡고, 이 어댑터는 구독자의 `receive`를 호출자 트랜잭션에서 부른 뒤 같은 트랜잭션에서 `inbox_new` 채널로 `NOTIFY`를 보낸다. 그래서 inbox 저장과 신호는 디스패처가 넘긴 트랜잭션과 함께 커밋되고 롤백된다(F16 §10.2). 이 트랜잭션은 F13 §3.1의 수신 tx(T3)이고, outbox를 `published`로 바꾸는 발행완료 tx(T4)와는 다른 트랜잭션이다(ADR-005). 메모리·Postgres·testkit 대역이 같은 `EventTransport` 계약 스위트를 돈다(ADR-024).

## 대안과 기각 이유
| 안 | 이유 |
|---|---|
| 끝까지 Postgres | 단순하고 안전하다. 버스트 한계가 측정되면 다시 본다(기본값으로 유지) |
| 모든 소비자를 한꺼번에 Streams로 | 위험이 한곳에 몰린다. 소비자 단위로 조금씩 옮기는 편이 안전하다 |
| Kafka | 무료 자원에서 메모리와 운영 비용이 너무 크고, 규모에 비해 과하다 |
| NATS JetStream | 써 본 경험과 스킬이 없고, 컨테이너가 하나 는다 |

## 결과
- 얻는 것: 정본이 바뀌지 않고 롤백이 쉽다. Phase 3에서 필요한 곳에만 들이고, "측정으로 정했다"는 서사가 남는다.
- 치르는 것: 어댑터 둘과 Reconciler, 그림자 비교 지표, 측정 시험을 만들어야 한다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| Redis 유실 | Reconciler(최근 10분 창)와 경보 `TransportLoss` |
| 재고와 전달이 장애 영역을 공유 | ADR-024의 장애 거동, 분리 트리거(phases/00 §5.2) |
| 측정 없이 취향으로 채택 | 합격 기준을 채우기 전에는 Streams를 채택하지 않는다. 기준을 완화하려면 사용자가 명시하고 기록한다 |

## 검증 방법
phases/00 §4.6 표로 판정한다. 시험은 08의 동시성·카오스 시험에 더한다.

## 실서비스라면
규모가 작으면 DB outbox + 폴링이나 Streams로 충분하다. 팀 사이에 재사용하거나 오래 보존해야 하면 Kafka를 쓴다.

## 재검토 조건
Phase 3 측정 결과가 나왔을 때. 이벤트가 초당 수천 건씩 계속 들어올 때. 며칠 넘는 이벤트 재생이나 독립 소비자 그룹 여러 개가 필요해질 때.

## 관련 ADR
ADR-005, ADR-006, ADR-010, ADR-020, ADR-021, ADR-024

## 개정 이력
- 2026-11-05: 사용자 일괄 확정(U1)으로 Accepted가 됐다. ADR-006을 대체하고, ADR-006은 같은 날 `Superseded by ADR-031`로 표시했다.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 지금 있는 `PostgresEventTransport`의 동작과 S3로 넘어간 몫을 설계 상세에 적었다(근거: `packages/infra/src/postgres/postgres-event-transport.ts`, 11-plan S1-8·S3-3·S3-4). 위험 표의 "합격 기준 충족 전 Accepted 금지"는 Streams 채택을 뜻하므로 그렇게 풀어 썼다. 2차 점검에서 "디스패처 트랜잭션"을 "디스패처가 넘긴 트랜잭션(F13 §3.1의 수신 tx T3, 발행완료 tx T4와 다름)"으로 고쳤다. 원래 표현이 T3와 T4를 한 트랜잭션으로 읽히게 해서 F13 §3.1과 부딪쳤다(근거: F13 §3.1·EV-02 시퀀스, `postgres-event-transport.ts`는 받은 `tx`만 쓴다). 근거 줄의 "ADR-006(Proposed)"는 ADR-006이 이 ADR로 대체됐으므로 고쳤다.
