# ADR-043: 주문→출고 사가(하이브리드 조정과 보상)
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 아직 구현하지 않았다. 6c(WMS)에서 `fulfillment` 모듈과 함께 만든다. 사가가 기대는 outbox·inbox 표와 디스패처도 S3 예정이라 아직 없다.
- 근거: Phase 6 WMS 항목(ADR-016) / ADR-005(outbox)·020(inbox)·021(선점·임대·펜싱·낙관적 버전)·025 / [phases/03-fulfillment.md](../design/phases/03-fulfillment.md) §5
- 구현 순서(P0 D24): 6c.

## 맥락
결제 확정에서 배송 완료까지는 여러 모듈과 사람의 작업(피킹·패킹)을 거치는 긴 흐름이다. 중간에 재고 부족, 취소, 파손, 배송 실패가 생기고, 그때마다 이미 한 일을 되돌리거나 환불 요청 같은 보상을 해야 한다. 흐름이 여기저기 흩어져 있으면 추적하기도 어렵고 보상을 정의하기도 어렵다.

## 결정
1. **모듈 사이는 코레오그래피, 모듈 안은 오케스트레이션으로 한다(하이브리드).**
   - commerce와 fulfillment는 이벤트로만 만난다. 이벤트 이름은 [phases/00 §8.3](../design/phases/00-platform-evolution.md)이 정본이다.
     - 정상 흐름: `order.paid` → `fulfillment.accepted | rejected` → `shipment.dispatched` → `shipment.delivered`
     - 결제 후 취소: `order.cancel_requested`(외부 사유면 `order.cancelled`, `order.disputed`, `payment.refunded{full=true}`) → `fulfillment.cancelled | cancel_rejected`. 부분 환불(`full=false`)로는 FO를 취소하지 않는다.
     - 반품: `order.return_requested` → `return.received` → `return.inspected`
     - 주소 정정: `order.address_corrected`
   - 배송지는 이벤트에 싣지 않고 `shippingAddressRef`로만 받는다. `AcceptOrder` 시점에 `order.GetShippingAddress`로 읽어서 풀필먼트 자체 봉투로 다시 암호화한다.
   - **`AcceptOrder`는 트랜잭션 하나다.** 접수, 할당(`AllocateInTx`), 상태 확정, outbox를 함께 커밋한다. `fulfillment.accepted`는 할당에 성공했을 때만 내고, 실패하면 같은 tx에서 `rejected`를 낸다. 그래서 "수락했다가 거절"하거나 "접수만 되고 할당 전에 죽는" 경우가 없다. 수락한 뒤에 멈추는 경우는 `fulfillment.cancelled`로 알리고, 상거래 주문은 이를 `fulfilling → cancelled`로 받는다. outbox 집합체 키는 `orderId`로 통일해서 주문 단위로 순서를 보장한다.
   - fulfillment 안에서는 `FulfillmentOrder` 애그리거트가 프로세스 매니저다. 상태와 다음 단계를 한 행에 두고 `version` 조건으로 갱신한다. 작업(PickTask, Package, Shipment)과 이벤트가 흐름을 움직인다.
2. **모든 단계는 멱등이고 재시작해도 안전하다.** inbox PK, 유일 키, 상태 조건부 UPDATE로 보장한다.
3. **보상은 이벤트로 표현한다.** 풀필먼트는 환불을 직접 하지 않고 `fulfillment.rejected`, `fulfillment.cancelled`, `return.inspected`를 발행한다. 환불은 상거래(결제)의 책임이고, 이 이벤트를 받는 쪽은 `payment-fulfillment-refunder`(P2)다. 환불 멱등 키는 이벤트 id에서 만든다.
4. **취소는 판정표(`CancelPolicy`)로 정한다.** 물리 작업이 어디까지 진행됐는지에 따라 즉시 취소, 되돌린 뒤 취소, 취소 불가(출고 후 반품 경로) 중 하나가 된다.
5. **피킹 작업은 선점·임대·펜싱 토큰으로 작업자 간 경합을 푼다.** 작업 중에 끊겨도 그때까지 진행한 분량은 남고, 같은 작업이 `OPEN`으로 돌아간다.
6. **사람이 판단해야 하는 이상은 자동 보상을 시도하지 않는다.** `ON_HOLD`로 두고 예외 케이스로 보낸다. 대기는 보상이 아니다.
7. **교환으로 생긴 신규 주문은 출고 게이트로 묶어 둔다(U23).**
   - 접수와 할당은 일반 주문과 같다. `release_gate_return_id`가 있는 동안에는 웨이브 후보에서 빠진다.
   - 연결된 반품의 `return.inspected` 환불 판정과 같은 트랜잭션에서 게이트를 연다. 판정이 `REJECTED`면 취소 판정표를 따른다.
   - 분할 배송은 구매자에게 배송 N건(`shipmentSeq`, `allDelivered`)으로 보여 준다. 주문 `delivered`와 에스크로 해제 기한은 `allDelivered`가 됐을 때만 시작한다.

## 설계 상세

### 비교
| 방식 | 장점 | 단점 | 판정 |
|---|---|---|---|
| 순수 코레오그래피 | 모듈 결합이 낮다 | 전체 흐름과 보상 규칙이 이벤트 핸들러에 흩어져 추적이 어렵다 | 모듈 사이에만 |
| 순수 오케스트레이션(전 구간) | 흐름이 명시된다 | 조정자가 상거래 상태까지 소유해 결합과 크기가 커진다 | 기각 |
| **하이브리드** | 경계는 이벤트, 내부는 드러나 있는 상태 머신 | 두 방식의 쓰임을 구분해야 한다 | **채택** |

### 보상 표
| 실패 지점 | 이미 한 일 | 보상 | 발행 |
|---|---|---|---|
| 할당 불가 | 주문 접수 | 접수 거절 | `fulfillment.rejected(reason)` → 상거래가 환불 |
| 피킹 쇼트 | SKU 약정 | 재계획, 안 되면 예외 케이스를 거쳐 취소·환불 | `fulfillment.cancelled` |
| 패킹 불일치·파손 | PICK 원장 | PUTBACK, 재할당 시도 | 필요하면 `fulfillment.cancelled` |
| 라벨 발급 실패 | PACKED 직전 | 백오프 재시도, 안 되면 대체 택배나 수동 처리 | 예외 케이스 |
| 배송 실패(시도 소진) | ISSUE 완료 | 반송(`RETURNED_TO_SENDER`) → `ReturnCase(origin=RTS)` → 반송 입고·검수·`RESTOCK` | `shipment.delivery_failed`(상거래는 에스크로 14일 상한을 멈추고 환불·재배송을 정한다), 반송 뒤 `return.inspected {orderId, origin:RTS}` |
| 주소 정정 불가(ON_HOLD 72시간 경과) | 할당 | 할당 해제 | `fulfillment.cancelled {reason: ADDRESS_NOT_CORRECTED}` |
| 배송 불가 지역 | 없음 | 접수 단계에서 거절(할당 없음) | `fulfillment.rejected {reason: ADDRESS_UNSHIPPABLE}` |
| 취소(PICKING) | PICK 원장 일부 | PUTBACK, 할당 해제 | `fulfillment.cancelled` |
| 취소(PACKED 이후) | 라벨 발급 | 취소 불가, 출고 후 반품으로 | `fulfillment.cancel_rejected` |

### 외부 호출 (택배 어댑터)
ADR-021 4번에 따라 선점(트랜잭션 1) → 외부 호출 → 완료(트랜잭션 2) 순서로 한다. 외부 호출은 택배사 멱등 키(`fo_id + seq`)와 `shipment`의 유일 키 (`fo_id`,`seq`)로 재시도해도 안전하게 만든다. 호출은 성공했는데 완료 트랜잭션 전에 죽으면, 재시도할 때 같은 운송장을 돌려받는다.

## 대안과 기각 이유
- **2PC·분산 트랜잭션**: 모듈러 모놀리스에서는 필요 없고, 나중에 서비스로 떼어 낼 때 깨진다.
- **상거래가 흐름 전체를 오케스트레이션**: 상거래가 물리 작업의 상태까지 알아야 해서 경계가 무너진다.
- **자동 보상만 하고 사람은 개입하지 않음**: 파손이나 분실 같은 판단은 자동화하는 비용이 크고 오판 위험도 높다.

## 결과
- 얻는 것: 흐름이 상태 머신으로 드러나고, 보상 규칙이 한곳에 모이고, 모듈 경계가 이벤트로 깔끔하게 나뉜다.
- 치르는 것: 판정표와 상태 머신 시험이 많아진다. 상거래와 이벤트 계약부터 합의해야 한다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 상태 전이 경합(취소 대 진행) | `version` 조건부 UPDATE, 진 쪽은 최신 상태로 다시 판정 |
| 이벤트 중복·순서 역전 | inbox 멱등, 집합체별 선두 규칙(F13, 집합체 키 = `orderId`), `fulfillment_order_event` 이력 |
| 보상 누락 | 이벤트 계약 시험(모든 실패 경로가 환불 근거 이벤트를 낸다), 대사 |
| ON_HOLD 방치 | 예외 큐 체류 시간 경보 |

## 검증 방법
- 상태 머신 전이 표 시험(허용·금지 전이 전부).
- 취소 판정표의 행마다 E2E를 돌리고, 취소와 진행이 겹치는 경합을 시험한다.
- 모든 실패 경로가 상거래가 소비할 보상 근거 이벤트를 내는지 계약 시험으로 확인한다.

## 실서비스라면
Temporal 같은 워크플로 엔진, 보상 SLA와 알림, 감사할 수 있는 사가 로그를 둔다.

## 재검토 조건
풀필먼트를 별도 서비스로 뗄 때(ADR-030 판정). 사가 단계가 늘어 상태 머신으로 감당하기 어려울 때.

## 관련 ADR
ADR-005, ADR-010, ADR-016, ADR-020, ADR-021, ADR-042, ADR-044, ADR-052(`InTx` 쌍을 사가로 바꾸는 추출 경로)

## 개정 이력
- 2026-11-05: 사용자 일괄 확정(U1)으로 Accepted.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. `InTx` 쌍의 추출 한계를 이 사가로 푼다고 적은 ADR-052를 관련 ADR에 더했다.
