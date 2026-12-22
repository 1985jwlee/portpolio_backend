# ADR-039: 결제 어댑터와 웹훅 멱등(포트, 상태 머신, 승인은 트랜잭션 밖)
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 아직 구현하지 않았다. `LedgerGateway`를 쓰는 최소 `payment`는 Phase 3에서, 카드 어댑터·웹훅 inbox·대사는 Phase 5에서 만든다. 지금 저장소에는 `payment` 모듈이 없다.
- 근거: Phase 3·5 / ADR-015(모의), ADR-016(PG 테스트 모드), ADR-020(inbox), ADR-021(선점·펜싱) / 2026-11-04 PG 후보 웹 검색(요약 수준, 재확인 필요)
- 구현 순서(P0 D24): Phase 3에는 `LedgerGateway`(포인트 우선 + USDC 혼합 결제, [ADR-048](ADR-048-mock-currency-and-mixed-payment.md)) 최소형만 둔다. 라이브는 POINT 단독 결제로 닫고, USDC 다리는 6d 입금 브리지 전까지 로컬·시험 환경에서만 연다(2026-11-05 사용자 결정 D1, P0 §1.4 G16. 3차 검토 항목 번호라 P0 결정표의 D1과 다르다). 카드 어댑터와 웹훅은 Phase 5다(P0 §1.4 G2).
- 관련 문서: [design/phases/02-commerce.md](../design/phases/02-commerce.md) §6

## 맥락
결제에는 외부 호출이 끼고, 승인 응답·웹훅·대사라는 세 경로가 같은 결제를 바꾼다. 웹훅은 중복되거나 순서가 뒤바뀌거나 유실될 수 있고, 위조될 수도 있다. 이 ADR을 쓸 때는 PG를 정하지 못했고 약관과 가입 조건도 불확실했다.

## 결정
1. **`PaymentGateway` 포트**(`prepare`/`approve`/`fetch`/`cancel`/`verifyWebhook`) 뒤에 결제 수단을 둔다.
   - `LedgerGateway`(Phase 3)
   - `FakeGateway`(시험)
   - `CardTestGateway`→`TossTestGateway`/`PortOneTestGateway`(Phase 5)
   - `UsdcEscrowGateway`(Phase 6d)

   PG는 U6(2026-11-05)에서 토스페이먼츠 테스트 모드로 정했다. 가입 조건이 맞지 않으면 모의 PG로 돌아가고, 조건과 웹훅 서명 방식은 **Phase 5 착수 때** 공식 문서로 다시 확인한다. 포트는 후보 둘(토스페이먼츠, 포트원)이 모두 구현할 수 있는 최소 공통 계약으로 설계한다.
2. **결제 상태 머신**
   - 기본 흐름: `initiated → awaiting_approval → approving → approved | failed | unknown | refund_pending`, 그리고 `initiated → expired`.
   - 환불 흐름: `approved|refund_pending|partially_refunded → refunding → refunded | partially_refunded`. `refunding`에서 일시 실패하면 `refund_pending`으로 돌아가 횟수 상한까지 재시도한다. 영구 실패는 `refund_failed`(수동 처리 큐와 경보)다. `refunding → approved` 전이는 없다.
   - **`refund_pending`** 은 PG 승인은 났지만 재고 확정이 거절된(`Exhausted`) 상태다. **돈이 잡혀 있으니 종결 상태가 아니다.** 같은 tx에서 `payment_refund` 행(멱등 키 `refund:<paymentId>:rejected_stock`)을 만들어, PG 취소가 실패해도 환불 행과 대사로 추적한다.
   - 모든 전이는 조건부 UPDATE다. PG 웹훅처럼 순번이 없는 외부 상태에 한해 상태 순위가 낮아지는 전이는 `NOOP`으로 처리한다. 내부 이벤트를 소비할 때의 역전 판정은 원천 집합체의 순번으로 한다(P2 §5.2, C14).
   - 한 주문 한 활성 결제 유일 인덱스에는 환불 진행 상태(`refund_pending`, `refunding`, `refund_failed`, `partially_refunded`)도 넣는다.
   - **환불 in-flight는 결제당 1건**이다(2026-11-05 3차 검토 C1). 새 환불 선점은 `approved`와 `partially_refunded`에서만 한다. `refund_pending→refunding`은 기존 환불 행을 재시도할 때만 쓴다. 선점 tx는 `payment → escrow` 순으로 잠그고, 같은 tx에서 `escrow.pending_refund_krw`를 CAS로 설정해 해제·분쟁·재개를 막는다(P0 R11).
   - 누적 환불이 결제액에 닿으면 `refunded`(잔여 0, `full=true`)가 된다.
   - `rejected_stock`, `late_sold_out`, `exchange_expired` 환불은 에스크로와 원장 보류가 없는 전용 분기다. payment만 쓴다.
3. **승인 호출은 트랜잭션 밖에서 한다**(선점 tx1 → 외부 호출 → 완료 tx2). 호출하는 동안 행 잠금을 쥐지 않고, `claim_token`이 맞아야 완료한다. 응답을 알 수 없으면 `unknown`으로 두고 대사가 확정한다.
4. **웹훅은 inbox에 저장만 하고 곧바로 200을 돌려준다**(토스 문서 기준 10초 제한, 최대 7회 재시도). 처리는 `MessageRunner`가 하고, **언제나 PG에서 권위 있는 상태를 다시 조회**한다. 서명 검증이 되면 검증하되 payload는 믿지 않는다.
5. **한 주문에 활성 결제는 하나**다. `payment`의 부분 유일 인덱스로 강제한다.
6. **금액은 서버가 정한다.** 클라이언트가 보낸 금액은 비교에만 쓴다. 다르면 `FLAGGED`로 표시하고 PG 취소와 경보를 낸다.
7. **대사 작업**이 오래 머문 `unknown`/`approving`/`awaiting_approval` 건을 PG에서 직접 확인한다. 하루 한 번 전수 대조도 한다.
8. **늦은 결제**(예약 만료 뒤 승인): 만료된 예약은 **되살리지 않는다.** 재고가 남아 있으면 **새 예약**(멱등 키 `late:<paymentId>`)으로 구매를 살리고, 없으면 `refund_pending`을 거쳐 자동 환불한다. 종결 상태를 바꾸지 않으므로 재고 복원 1회 불변식(I4)이 지켜진다.
9. 카드번호는 받지도 저장하지도 않는다. `provider_payment_key`는 **ENC**다.
10. **확정 결과 구분**: 확정 tx는 다음 셋 중 하나를 돌려준다.
    - `Confirmed`
    - `AlreadyConfirmed`: 같은 결제를 다른 경로가 먼저 정상 확정했다. NOOP이고 **PG 취소를 하면 안 된다**.
    - `Exhausted`: 환불로 간다.

    PG 취소는 `Exhausted`와 `late_sold_out`일 때만 한다. 웹훅·대사 경로는 inbox `claim_token`과 payment `version` CAS로 완료한다.
11. **환불 트리거 소비자** `payment-fulfillment-refunder`가 `fulfillment.rejected`, `cancelled`, `return.inspected`를 받아 `RefundPayment`를 부른다. 환불 멱등 키는 `refund:<paymentId>:<eventId>`다.
    - **`fulfillment.cancelled{reason:'EXTERNAL'}`은 다시 환불하지 않는다.** 이 이벤트는 우리가 낸 `payment.refunded{full:true}`의 결과다.
    - `RefundPayment`는 주문 전이(`MarkCancelledInTx`, `MarkRefundedInTx`)까지 같은 tx에서 하는 조율자다(B12 쌍 #7). order와 escrow는 `payment.refunded`를 보고 상태를 바꾸지 않는다.
    - `payment.refunded`와 `refund_pending`은 `refundLegs[{asset, amount, krwValue}]`와 `full: boolean`을 싣는다.

## PG 선정 기준 (착수할 때 적용)
1. 카드 없이 가입할 수 있고 무료다.
2. 테스트 모드에서 승인, 취소, 부분 취소, 웹훅 재시도를 재현할 수 있다.
3. 약관상 모의 시연이 허용된다.
4. 위젯 스크립트와 프레임 도메인을 CSP에 넣을 수 있다.
5. 웹훅을 검증할 수단이 있다.

후보: 토스페이먼츠(1순위, 테스트 키와 10초/7회 확인. U6에서 채택), 포트원 V2(Standard Webhooks 헤더 확인), KG이니시스·NICE·Stripe·PayPal(미확인).

## 대안과 기각 이유
- **웹훅만으로 상태 변경**: 위조, 역전, 유실에 약하다.
- **승인 호출을 트랜잭션 안에서**: 외부 호출 동안 행 잠금을 쥐어 장애가 번진다(ADR-021 규칙 위반).
- **PG를 이 ADR에서 확정**: 쓸 당시에는 약관과 가입 조건이 불확실해 낡은 결정이 될 수 있었다. 확정은 다음 날 U6에서 했고, 조건 재확인은 Phase 5로 남긴다.
- **클라이언트 금액 신뢰**: 변조된다.

## 결과
- 얻는 것: PG를 쉽게 바꿀 수 있고, 중복·역전·유실·위조에 강한 결제 경로가 생긴다. `FakeGateway`로 시험할 수 있다.
- 치르는 것: 대사 작업, `unknown` 상태, 권위 재조회로 호출량이 는다(PG 호출 한도 확인 필요).

## 위험과 완화
| 위험 | 완화 |
|---|---|
| PG 약관이 모의 시연을 허용하지 않음 | `FakeGateway`로 전체 흐름을 먼저 완성하고 어댑터는 마지막에 붙인다. 대체 후보를 둔다 |
| 재조회 호출이 PG 한도에 걸림 | 웹훅 건당 1회 조회, 대사 주기 조절(한도는 미확인) |
| PG 위젯과 엄격한 CSP가 충돌 | 결제 라우트에만 별도 헤더(설계 문서 §17.2) |

## 검증 방법
계약 시험 스위트(승인, 거절, 타임아웃, 중복, 역전)를 모든 구현이 통과해야 한다. 카오스 시험: 중복 웹훅, 웹훅 유실, 승인 직후 크래시.

## 실서비스라면
PG 계약, 정산 규정, PCI 범위 최소화(위젯에 위임), 부정 거래 탐지.

## 재검토 조건
Phase 5 착수 때 PG 조건을 다시 확인할 때. 웹훅 서명이 되는 PG로 정해질 때(검증 강화). 대사 호출이 한도에 닿을 때.

## 관련 ADR
ADR-015, ADR-016, ADR-020, ADR-021, ADR-026, ADR-038, ADR-048

## 개정 이력
- 2026-11-05: 사용자 일괄 확정(U1)으로 Accepted. 3차 검토 C1(환불 in-flight 결제당 1건, `pending_refund_krw` 표식)을 결정 2에 반영했다.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 상태 줄의 확정 설명을 이 절로 옮겼다. 결정 1의 "PG 최종 선정은 Phase 5로 미룬다"를 P0 U6(2026-11-05, 토스페이먼츠 테스트 모드 확정, 모의 PG 폴백, 조건은 Phase 5에서 재확인)에 맞춰 고쳤다. 구현 순서 줄에 라이브 POINT 단독(D1, G16)을 덧붙였다. 결정 9가 10·11 뒤에 있던 배치를 번호 순서로 바로잡았다(번호는 그대로). 2차 점검에서 라이브 POINT 단독 결정의 "D1"이 P0 결정표의 D1(모듈러 모놀리스 유지)이 아니라 3차 검토 항목(커밋 `552efb7`)이라고 밝히고, `UsdcEscrowGateway`의 단계를 ADR-016 표대로 6d로 좁혀 적었다.
