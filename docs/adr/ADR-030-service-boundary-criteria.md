# ADR-030: 서비스 경계 기준(모놀리스를 유지하고 5축으로 판정해 KataGo만 분리)
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 판정 대상인 Phase 1~6 모듈은 아직 없다. M1 모듈(identity·events·observability)은 모두 한 모놀리스 안에 있고 모듈 순환 금지 B5는 `scripts/arch.ts`가 검사하지만, 층·`InTx` 허용 쌍 규칙 B12는 구현하지 않았다(design/01 §5, 제안 단계). KataGo 워커는 Phase 2에서 만든다.
- 근거: 사용자 요청(기획안 4개 영역 아키텍처 설계) / ADR-001(모듈러 모놀리스) / ADR-009(KataGo 비동기) / M1 실측(Bun WS 안정·메모리)
- 관련 문서: [phases/00 §2~3](../design/phases/00-platform-evolution.md)

## 맥락
Phase 1~6에서는 모듈이 많이 는다(game, chat, analysis, ledger, catalog, deal, order, payment, escrow, settlement, pricefeed, inventory, fulfillment, support). 어느 것을 서비스로 떼고 어느 것을 모듈로 둘지 기준이 없으면 영역마다 다르게 판단하게 된다. 무료 호스팅(단일 호스트)에서는 서비스 하나를 늘릴 때 드는 비용(계약, 분산 장애, 메모리)이 크다.

## 결정
1. **기본값은 분리하지 않는 것이다.** 모놀리스 안의 모듈로 둔다(ADR-001 유지).
2. 분리 판정은 5축(독립 확장, 언어/런타임, 자원 프로파일, 장애 격리, 배포 주기)으로 한다. 두 축 이상이 강하게 해당할 때만 별도 프로세스·이미지를 검토한다. 한 축만 해당하면 같은 이미지에서 엔트리포인트를 나누는 것으로 푼다.
3. 판정 결과, **KataGo 분석 워커만 분리**한다(Phase 2). 나머지 모듈은 그대로 둔다. `ws-gateway`를 사이트용과 룸용으로 나눌지는 `/ws/room`이 들어오는 6a 이후에 재서 다시 판단하고, 나눈다면 엔트리포인트 인자로 한다. 구현 순서 D24에서 바둑이 마지막이라 Phase 4 시점에는 `/ws/room`이 없다.
4. 모듈 간 동기 의존은 피호출 층 ≤ 호출자 층일 때만(L0~L5, 같은 층 허용) 허용한다(경계 규칙 B12). 위 방향은 이벤트로 잇는다. 하위 모듈이 상위 상태를 알아야 하면 하위가 포트를 소유하고 상위가 구현을 등록한다(의존 역전). 같은 층 호출을 허용하므로 층 규칙만으로는 순환을 막지 못한다. 그래서 모듈 순환 금지 B5를 함께 검사한다.
5. **모듈 간 한 트랜잭션은 `*InTx` 공개 usecase의 허용 쌍으로만** 한다. B12의 두 번째 절이고, 정본은 [phases/00 §2.4](../design/phases/00-platform-evolution.md)다.
   - `TxContext`를 첫 인자로 받고 `uow.run`을 부르지 않는 함수만 참여할 수 있다(M1 F16 §8.2의 중첩 금지는 유지).
   - 트랜잭션을 연 command usecase 하나가 조율자다.
   - 직접 호출은 피호출 층 ≤ 호출자 층일 때만 한다. 피호출 층이 더 높으면 호출자가 소유한 포트로 역전한다.
   - 허용 쌍은 정본 표의 10건이다: support→chat, order→deal·ledger·payment·escrow, analysis→ledger, payment→ledger·order·escrow, escrow→ledger·order, settlement→ledger, fulfillment→inventory. 목록 밖의 호출은 CI가 실패시킨다.
   - 쌍 #1의 조율자는 support의 `OpenTicket`·`ClaimTicket`·`ReleaseTicket`·`ReplyTicket`·`ResolveTicket`·`CloseTicket`·`TicketAutoCloser`·`TicketLeaseReaper`이고, 호출 대상은 chat의 `OpenRoomInTx`·`PostMessageInTx`·`CloseRoomInTx`·`AddParticipantInTx`·`RemoveParticipantInTx`다.
   - 쌍 #10의 조율자는 fulfillment의 `AcceptOrder`(할당 포함 단일 tx), `DispatchShipment`/`HandOverShipments`, 피킹·패킹·PUTBACK·반품 입고·재입고 작업이고, 호출 대상은 inventory의 `AllocateInTx`·`ReleaseAllocationInTx`·`IssueInTx`·`RecordMovementInTx`다(다품목은 `sku_id` 오름차순).
   - 쌍 #11(`realtime.AppendRoomLogInTx`)은 쓰지 않고 예약만 해 둔다. 룸 지연 예산 초과가 측정으로 확인될 때만 이 ADR을 고치면서 추가한다.
   - 트랜잭션 안에서 외부 호출은 하지 않는다. 각 `InTx`는 자기 outbox를 같은 tx에 기록한다.
   - `game → ledger`, `game → chat`, `fulfillment → order`, `inventory → deal`은 허용하지 않고 이벤트로만 잇는다.

## 설계 상세
층 배치는 다음과 같다.
- L1: identity, events, observability
- L2: realtime, catalog, pricefeed
- L3: game, chat, deal, guestbook
- L4: analysis, ledger, order, inventory
- L5: payment, escrow, settlement, fulfillment, support

분석 워커(`analysis`)는 `ledger`와 같은 L4이고, 쌍 #6은 같은 층 호출이다(R3 허용).

**B12 검사 구현(제안)**: `modules/layers.json`(모듈→층)과 `modules/tx-pairs.json`(허용 쌍)을 정본 파일로 두고, `check:arch`가 dependency-cruiser 결과와 대조한다. 검사 항목은 넷이다.
- (a) 다른 모듈은 `index`만 임포트한다.
- (b) 직접 임포트는 피호출 층 ≤ 호출자 층일 때만 한다.
- (c) `…InTx` 심볼 임포트는 `tx-pairs.json`에 있는 (호출자 모듈→함수)만 허용한다.
- (d) `*-in-tx.ts`는 `UnitOfWork`·`.run(`을 임포트하거나 호출하지 않는다.

쌍마다 원자성 계약 시험(조율자가 롤백하면 참여 모듈의 변경과 outbox가 남지 않음)을 둔다. 후보별 판정표와 의존 그래프는 phases/00 §2~3에 있다.

2026-12-22 기준으로 `layers.json`·`tx-pairs.json`은 아직 없다. M1 모듈은 모두 L1이라 층 규칙이 걸릴 호출이 없다. 대신 지금 도는 모듈 간 검사는 B4·B13(다른 모듈은 `-contract` 패키지만 임포트)과 B14(identity가 아닌 모듈은 identity를 임포트하지 않음)이고, ADR-052가 정했다. B5는 `scripts/arch.ts`가 파일 간선을 패키지로 접은 그래프에서 순환을 찾는다.

## 대안과 기각 이유
- **서비스 여러 개로 분리(MSA)**: 무료 단일 호스트의 자원과 계약 비용이 너무 크다. ADR-001의 서사("필요가 증명된 지점만 분리")와도 반대다.
- **분리 후보를 지금 확정**: 필요가 측정으로 증명되기 전이다. 기준으로 판정하고 결과만 기록한다.
- **KataGo도 모듈로(같은 프로세스)**: CPU가 폭주하면 사이트 전체가 위험해지고, 네이티브 바이너리가 꼭 필요하다.

## 결과
- 얻는 것: 판정을 다시 해도 같은 결과가 나오고, 모듈 추가가 구조 규칙(층)으로 통제된다.
- 치르는 것: 분석 워커의 별도 이미지와 자원 한도를 관리해야 하고, 층 규칙(B12) 검사를 더해야 한다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 층 배치가 어색한 모듈 | 층은 제안이고 영역 설계에서 조정한다. 바꾸면 이 ADR을 고친다 |
| 분리 후 계약 불일치 | 분석 요청/결과는 이벤트 스키마(05 규약)와 골든 JSON 시험으로 고정한다 |

## 검증 방법
- CI 의존성 검사 B12(층 + `InTx` 허용 쌍). 허용 목록 밖의 호출 샘플이 실패해야 한다.
- 쌍별 원자성 계약 시험
- 분석 워커를 kill한 뒤 재선점 시험(ADR-021)
- 사이트 부하 중에 분석을 함께 돌려도 p95가 나빠지지 않는지

## 재검토 조건
분리 후보가 늘 때. 룸 실시간이 `--surface=room` 분화로 모자라 별도 서비스가 필요하다고 측정될 때.

## 관련 ADR
ADR-001, ADR-009, ADR-012, ADR-021, ADR-022, ADR-052

## 개정 이력
- 2026-11-05: 사용자 일괄 확정(U1)으로 Accepted가 됐다.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 결정 5의 긴 문장을 항목으로 나눴다. B12 정본 파일이 아직 없고 지금은 B4·B13·B14와 B5가 모듈 경계를 검사한다는 사실을 설계 상세에 적었다(근거: design/01 §5 B12 '구현하지 않음', `.dependency-cruiser.cjs`, `scripts/arch.ts`). 관련 ADR에 ADR-052를 더했다. 2차 점검에서 허용 쌍 목록의 `escrow→ledger`를 정본 표 쌍 #8(escrow `ReleaseEscrow` → ledger `PostJournalsInTx`·order `MarkCompletedInTx`)에 맞춰 `escrow→ledger·order`로 고쳤다(phases/00 §2.4).
