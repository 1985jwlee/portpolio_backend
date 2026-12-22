# ADR-042: 이중 원장(판매 재고와 물리 재고, 2단계 할당)
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 아직 구현하지 않았다. 6c(WMS)에서 `inventory`·`fulfillment` 모듈과 함께 만든다.
- 근거: Phase 6 WMS 항목(ADR-016) / ADR-010(상거래 재고 정합성)·ADR-021(동시성)·ADR-025(쿼리 계층)·ADR-026(데이터 보호) / [phases/03-fulfillment.md](../design/phases/03-fulfillment.md) §3.4·§4
- 구현 순서(P0 D24): 6c(Phase 5 이후). 약정 활성화와 진행 중인 딜의 초기 동기화는 P0 §1.4 G5를 따른다.

## 맥락
상거래는 타임딜 재고를 Redis Lua로 선점하고 확정 수량을 Postgres에 둔다(ADR-010, ADR-038). 그런데 창고의 물리 재고는 이와 별개의 사실이다. 팔았는데 물리 재고가 없을 수 있고(오버셀), 물리 재고는 있는데 격리나 파손 때문에 팔 수 없을 수도 있다. 두 정본이 서로를 모르면 불일치가 풀필먼트 단계에 가서야 드러난다.

같은 SKU에 할당이 동시에 몰리는 지점도 재고 정합성에서 가장 경합이 심한 곳이다.

## 결정
1. **수량을 세 가지로 나눈다.**
   - ① 물리 재고: 원장에서 파생한다.
   - ② 약정: 주문 할당과 채널 약정을 합한 것이다.
   - ③ 판매 가능 재고: 상거래가 소유하고, 약정을 넘을 수 없다.

   `available_total`은 ISSUE로 건물을 떠나기 전까지 판매 대상 위치(`SELLABLE_KINDS = STORAGE·PICK_FACE·STAGING`)에 있는 AVAILABLE 수량의 합이다. `PICK`, `PUTBACK`, `MOVE`처럼 이 집합 안에서 움직이는 이동은 합계를 바꾸지 않는다.
2. **물리 재고의 정본은 추가 전용 이동 원장(`inventory.ledger_entry`)이다.** 잔고(`stock_balance`)와 포지션(`sku_position`)은 같은 트랜잭션에서 갱신하는 물질화된 파생값이고, 대사로 검증한다. 모든 이동은 `from → to` 쌍이고 창고 밖은 가상 위치 `EXTERNAL`로 둔다.
3. **할당은 2단계로 한다.**
   - (a) SKU 수준 약정: `sku_position` 조건부 UPDATE가 불변식 `allocated + earmarked ≤ available`을 판정하는 유일한 심판이다.
   - (b) 로케이션 수준 계획: 출고 지시 시점에 로트와 위치를 고른다.
   - (b)가 실패해도 (a)는 그대로 두고 쇼트 피킹 예외로 푼다.
4. **채널 약정(earmark)**
   - 타임딜은 게시(`deal.published`) 시점에 `inventory`에서 물리 재고를 먼저 묶는다(`EarmarkStock`, 조건부 UPDATE). 실패하면 `inventory.earmark_rejected`를 낸다.
   - 판매 가능 총량은 약정을 넘지 못한다. 이 상한 규칙은 상거래(`deal`)가 받는다. `deal_read.sku_capacity`로 1차 검증하고 약정이 최종 심판이며, 동기 호출은 없다.
   - 주문이 결제되면 약정이 할당으로 소비된다. 할당 행에는 출처(`origin_ref`: `earmark:deal:<id>` | `free`)를 남긴다.
   - **약정 해제**: 딜이 `closed`가 되어도 약정은 그대로다. 딜이 `settled`(`deal.settled {confirmedQty}`)가 되면 소비 대기분(`confirmedQty` − 채널 누계 `consumed−returned`)을 뺀 나머지만 해제한다. 정상이라면 이 값은 `totalQty − confirmedQty`와 같다. 결제는 확정됐는데 `order.paid`가 아직 소비되지 않은 주문이 있을 때 약정이 먼저 사라지는 일을 막으려는 것이다.
   - **취소 복귀**: 취소로 풀린 할당을 약정으로 돌리는 일은 이벤트(`deal.restocked`)가 아니라 `ReleaseAllocationInTx`의 같은 트랜잭션에서 출처를 보고 한다. 정산 전 약정이면 `earmarked +q`, 정산 후면 자유 재고로 돌린다. 해제와 복귀 사이에 `deal.settled`가 끼어들면 약정이 새거나 두 번 잡히기 때문이다.
   - `deal.restocked`(사유 `cancel`·`demo_cancel`)는 상거래의 `deal.stock`과 Redis를 복원하라는 신호일 뿐 약정을 바꾸지 않는다. demo 주문은 약정을 소비한 적이 없다.
   - 이벤트 이름은 [phases/00 §8.3](../design/phases/00-platform-evolution.md)이 정본이다(`deal.published`, `deal.settled`, `deal.stock_adjusted`, `deal.restocked` 수신).
5. **트랜잭션 경계**: 1단계 할당은 B12 허용 쌍 #10이다. 조율자 `fulfillment.AcceptOrder`가 한 트랜잭션에서 접수, `inventory.AllocateInTx`(줄마다 `sku_id` 오름차순), 상태 확정, outbox(`fulfillment.accepted | rejected`)를 함께 커밋한다. 같은 쌍에 속하는 다른 호출은 `ReleaseAllocationInTx`, `IssueInTx`, `RecordMovementInTx`(PICK·PUTBACK·RETURN_RECEIPT·RESTOCK·DISPOSE)이고 전체 목록은 phases/03 §8.4에 있다. `inventory`는 상위 모듈을 호출하지 않는다.
6. **대사 6종(R1~R6)을 정기적으로 돌린다.** 파생값(R1~R3)은 자동으로 다시 계산한다. 두 정본이 어긋난 경우(R4), 보존 법칙 위반(R5), 실사 차이(R6)는 사람 개입 큐로 보낸다.

## 설계 상세

### 불변식
```
P1 allocated_total + earmarked_total ≤ available_total        (sku_position CHECK + 조건부 UPDATE)
P2 stock_balance.on_hand ≥ 0                                  (CHECK)
P3 원장 합 = 잔고                                             (같은 tx 갱신 + R1)
P4 issued ≤ allocated                                         (출고 UPDATE 조건)
P5 한 주문 줄당 활성 할당 합 ≤ 주문 수량                       (usecase + 시험; DB 단일 CHECK로 표현하기 어려움)
P6 원장은 불변                                                (애플리케이션 경로에 UPDATE/DELETE 없음)
```

### 이동마다 P1이 깨지지 않는 이유 (숫자로 확인)
STORAGE 10, `allocated=10`(전량 할당)에서 시작한다.
- `PICK` 1: STORAGE→STAGING은 집합 안 이동이라 `available`은 10 그대로다. P1 성립.
- `ISSUE` 1: `available 9`, `allocated 9`로 함께 줄어든다. P1 성립. ATP는 변하지 않는다(이중 계산 없음).
- 취소: `PUTBACK` 1(`available` 유지)과 할당 해제(`allocated 9`)로 ATP가 1 늘어난다.
- 파손 `ADJUST_MINUS` 1: `available − q ≥ allocated + earmarked`를 만족하지 못해 거절된다. 영향받는 할당을 먼저 해제하고 재할당·백오더·취소로 푼 다음 조정한다.

자세한 표는 phases/03 §3.4에 있다.

### SKU 수준 할당 (개념)
```
UPDATE inventory.sku_position
   SET allocated_total = allocated_total + :q, version = version + 1
 WHERE sku_id = :sku AND available_total - allocated_total - earmarked_total >= :q
```
0행이 나오면 재고가 부족한 것이다. 같은 SKU의 포지션 행은 한 번에 한 트랜잭션만 쓸 수 있으므로 할당이 직렬화된다. 다품목 주문은 포지션 행을 `sku_id` 오름차순으로만 갱신해서, (A,B) 주문과 (B,A) 주문이 서로 막히는 교착을 피한다. 트랜잭션 하나에 2~5ms가 걸린다고 보면 SKU당 초당 200~500건을 처리한다(제안, 미측정). 타임딜 폭주는 상거래의 Redis 선점에서 이미 걸러지므로, 여기까지 오는 속도는 결제가 끝나는 속도다.

### 왜 이중 원장인가
- 판매 가능 재고만 두면 격리·파손·분실·실사 차이 같은 물리적 현실을 표현할 수 없다.
- 물리 재고만 두면 타임딜 같은 고속 선점에서 DB 경합이 커진다. ADR-010이 Redis를 쓴 이유가 이것이다.
- 둘을 약정이라는 접점 하나로 이으면 각 정본의 책임이 분명해지고, 불일치는 약정 대사(R4) 한 곳에서 잡힌다.

## 대안과 기각 이유
- **상거래 재고 하나로 통합**: 물리적 현실을 표현하지 못하고, 타임딜 경합을 DB로 끌고 들어온다.
- **원장 없이 잔고만 둠**: 변동 근거가 남지 않아 대사·감사·재구성을 할 수 없다.
- **주문을 받을 때 위치 수준 할당까지 확정**: 그 뒤의 재고 이동이나 보충이 반영되지 않아 쇼트가 늘어난다.
- **SKU 포지션 없이 위치 잔고만 잠금**: 불변식을 판정할 단일 심판이 없어 부분 잠금, 교착, SKIP LOCKED 때문에 생기는 거짓 부족 같은 문제가 생긴다.
- **물리 재고를 Redis에 둠**: 정본은 DB에 둔다는 ADR-010·021의 원칙과 충돌한다.

## 결과
- 얻는 것: 약정 ≤ 물리라는 오버셀 방지 근거, 모든 재고 변동의 추적 가능성, 대사로 하는 자기 점검.
- 치르는 것: 원장·잔고·포지션·할당·약정 5종 테이블과 대사 잡, 핫 SKU 직렬화, 상거래와 맺는 약정 계약.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 핫 SKU 포지션 행 경합 | 처리량 측정(W2), 필요하면 슬롯 분할(미결) |
| 다품목 주문끼리 포지션 행 교착 | `sku_id` 오름차순 갱신 규칙(CI 코드 리뷰 체크, AC-WM-14 동시성 시험) |
| 딜 마감과 늦게 온 `order.paid` 사이에 약정이 사라짐 | 약정은 `settled`에서 소비 대기분을 뺀 만큼만 해제(AC-WM-15), 취소 복귀는 해제와 같은 tx에서(AC-WM-19) |
| 원장이 계속 커짐 | 파티셔닝 후보(미결), 월별 요약 테이블 |
| 두 정본 불일치(R4) | 약정 이벤트, 대사, 경보, 사람 개입 큐 |
| 파생값이 원장과 어긋남 | 같은 tx 갱신, R1~R3 자동 재계산, `pf_wms_invariant_violations_total` |
| 로케이션 선택의 거짓 부족 | 1차는 SKIP LOCKED, 2차는 일반 FOR UPDATE(id 순서) |

## 검증 방법
- 속성 기반: 임의의 이동 시퀀스에서 P1~P4가 유지되고 원장 합과 잔고가 같다.
- 동시성: 마지막 1개에 N=50 동시 할당을 걸면 정확히 1건만 성공한다.
- 대사: 불일치를 주입하면 R1~R6이 잡아내고, 정상 데이터에서 오탐은 0건이다.

## 실서비스라면
다중 창고와 재고 풀, 미리 나눈 슬롯, ERP와의 야간 대사, 재고 가시성 서비스(ATP 캐시)를 둔다.

## 재검토 조건
핫 SKU 직렬화가 p95를 위협할 때. 다중 창고가 필요해질 때. 상거래가 재고 정본을 옮기려 할 때(ADR-010 변경).

## 관련 ADR
ADR-010, ADR-016, ADR-021, ADR-025, ADR-026, ADR-038, ADR-043

## 개정 이력
- 2026-11-05: 사용자 일괄 확정(U1)으로 Accepted.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 맥락의 상거래 재고 설명에 확정 수량을 동기 갱신하도록 바꾼 ADR-038을 근거로 덧붙이고 관련 ADR에 더했다.
