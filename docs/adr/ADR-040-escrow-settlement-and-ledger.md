# ADR-040: 에스크로·정산 상태 머신과 복식 원장
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 아직 구현하지 않았다. `ledger`와 최소 `escrow`는 Phase 3에서, 분쟁·동결·자동 확정·`settlement`는 Phase 5에서 만든다. 지금 저장소에는 `ledger`·`escrow`·`settlement` 모듈이 없다.
- 근거: ADR-016(에스크로 초안, 자동 확정 기한 미결), ADR-011(정산 통화) / Phase 5 DoD
- 구현 순서(P0 D24): Phase 3에서 `ledger`(POINT·모의 USDC)와 **최소 `escrow`** 를 만든다. 최소 escrow는 `held`·`released`·`refunded`만 쓰는 hold / release / refund이고, `ConfirmPurchase`가 `escrow` 행을 만들며 환불 쌍 #7도 이때 켠다. 분쟁(`disputed`), 반품 동결(`frozen`), `settlement`, 자동 확정 타이머는 Phase 5에서 더한다. 같은 표와 경로를 넓히는 것이라 소급 이관 절차는 없다(P0 §1.4 G4). 혼합 결제의 다리별 에스크로·정산 분개는 [ADR-048](ADR-048-mock-currency-and-mixed-payment.md)에 있다.
- 관련 문서: [design/phases/02-commerce.md](../design/phases/02-commerce.md) §7~§9, [phases/00 §2.4~2.5](../design/phases/00-platform-evolution.md)
- **원장 소유**: `ledger` 모듈은 하나이고 **이 ADR이 스키마 정본**이다(P0 D20). 바둑 보상은 [ADR-037](ADR-037-simulated-points-ledger.md)이 같은 원장의 `POINT` 자산 규칙과 `reward` 상태 머신으로 정한다. 다른 모듈은 `ledger`의 공개 `*InTx`(`PostJournalsInTx`와 그 길이 1 특수형 `PostJournalInTx`, `ReverseJournalInTx`, `ConfirmRewardInTx`, `FlagRewardInTx`)만 쓴다(B12).

## 맥락
ADR-016은 에스크로 상태 흐름만 초안으로 두고 자동 확정 기한을 미결로 남겼다. 정산·원장의 계정 체계, 반올림, 분쟁을 누가 판정하는지도 정하지 않았다.

## 결정
1. **에스크로**
   - 결제 승인과 **같은 트랜잭션에서 `held`로 만든다**(Phase 3부터).
   - 전이: `held → released | disputed | refunded | frozen`, `frozen → held(재개) | refunded | disputed`, `disputed → released | refunded`. Phase 3은 `held → released | refunded`만 쓰고, 나머지 전이와 자동 확정 타이머는 Phase 5에서 더한다.
   - 환불 규칙은 해제 전 상태(`held`, `frozen`, `disputed`)에 적용한다.
   - **`frozen`** 은 반품 요청(`order.return_requested`)이나 배송 실패(`shipment.delivery_failed`)로 **해제 타이머를 멈춘** 상태다. 반품 환불로 판정되면 `refunded`, 반품이 거절되면 기한을 다시 잡고 `held`로 돌아간다.
   - 모든 전이는 조건부 UPDATE다. 자동 확정, 수동 확정, 분쟁, 동결은 `held`에서 한쪽만 성공한다.
   - **조율자**(2026-11-05 3차 검토 반영). order 쓰기는 언제나 마지막이다.
     - 해제(수동, 자동, 분쟁 판매자 승): escrow의 `ReleaseEscrow`(escrow → ledger → `order.MarkCompletedInTx`, 쌍 #8)
     - 취소·환불: payment의 `RefundPayment`(payment → escrow `RefundInTx` → ledger → `order.MarkCancelledInTx`/`MarkRefundedInTx`, 쌍 #7)
     - 반품 동결: 요청 tx의 `FreezeInTx`(쌍 #5)
   - **환불 진행 표식**: 카드 환불 선점 tx가 `payment → escrow` 순으로 잠그고 `escrow.pending_refund_krw`와 `pending_refund_id`를 CAS로 설정한다. 자동 해제, 수령 확인, 분쟁 제기·판정, `frozen→held` 재개는 표식이 0일 때만 할 수 있다. 표식을 지우고 부분 환불 뒤 재개하는 일은 환불 완료 tx만 한다. PG 환불과 판매자 정산이 둘 다 나가는 이중 지급을 막기 위해서다(P0 R11).
   - **분쟁은 `held`와 `frozen_reason='delivery_failed'`에서만** 열 수 있다. 반품·교환 케이스가 진행 중이면 거절한다.
2. **자동 확정 기한**(ADR-016 미결 해소, U10 확정 2026-11-05)
   - 배송 완료 후 **7일**. 배송 완료 이벤트가 없으면 출고 후 **14일**이다. `delivery_failed`가 오면 이 상한을 멈춘다. 7일은 관행을 단순하게 줄인 값이고, 14일 상한은 여기에 딸린 설정값이다.
   - **반품 가능 기한은 배송 완료 후 5일**로 자동 확정(7일)보다 짧게 둔다. 설정 검증이 `RETURN_WINDOW_DAYS < ESCROW_AUTO_RELEASE_DAYS_AFTER_DELIVERY`를 강제한다. 반품 요청이 해제보다 먼저 와야 `frozen`이 의미가 있다.
   - 값은 설정 키로 빼고, **시연용 시간 압축**(`ESCROW_TIME_SCALE`)을 둔다. 모든 기한은 `DemoClock` 포트 하나로 계산하고, 설정 검증은 압축한 뒤의 실효값으로 한다(여유 ≥ k × 소비자 p99 지연).
   - 반품 동결은 요청 tx의 `FreezeInTx`로 동기 처리한다. 해제 tx의 `MarkCompletedInTx`는 주문이 `delivered`일 때만 성공하는 CAS라서, 반품과 해제가 어느 순서로 오든 한쪽만 성공한다.
3. **분쟁**: 구매자가 제기하고(자유 텍스트는 ENC), 관리자가 수동으로 판정한다(`seller_wins`/`buyer_wins`). 부분 판정과 SLA는 범위 밖이다.
4. **정산**
   - `settlement`가 `escrow.released`를 소비해 `settlement.escrow_id` 유일 제약으로 한 번만 만든다.
   - 환율은 **결제 시작 때 고정한 스냅샷**을 쓴다. **포인트를 포함한 모든 결제 수단**이 결제 시작 때 스냅샷을 고정한다.
   - 환산은 함수 하나로 하고 **임의 정밀도 정수**(JS `BigInt`, SQL `numeric`)로 계산한다. `krw·10¹⁴`는 `krw > 92,233`이면 64비트를 넘기 때문이다. 기본 식은 아래와 같고, 화면 표시용은 `half_up`이다. `rounding_dust`는 원장 행으로 남기고 `net+fee+dust=gross`가 항상 성립한다.
     ```
     gross = floor(krw·10¹⁴/rate)
     net   = floor(krw·10¹⁴·(10000−bps)/(rate·10000))
     fee   = floor(krw·10¹⁴·bps/(rate·10000))
     dust  = gross − net − fee ∈ {0,1}
     ```
   - **정산 입력은 에스크로의 잔여 다리다.** 부분 환불이 있었다면 `escrow_leg.amount − refunded_amount`다. 잔여 POINT 다리를 `P_rem`, 잔여 USDC 다리를 `u_rem`이라 하고, `T_rem = P_rem(1 POINT = 1 KRW) + 잔여 USDC 다리의 결제 시 KRW 가치`로 둔다.
   - **정본 식은 P2 §8.5.1의 유리수 `x_eff`** 다.
     ```
     x_eff     = max(T_rem·10¹⁴/rate, u_rem)      (유리수)
     gross_rem = floor(x_eff)
     r         = gross_rem − u_rem                (플랫폼 부담, 항상 ≥ 0)
     net       = floor(x_eff·(10000−bps)/10000)
     fee       = floor(x_eff·bps/10000)
     dust      = gross_rem − net − fee ∈ {0,1}
     ```
     **`net`과 `fee`는 `gross_rem`을 먼저 내린 값에서 다시 내리지 않는다.** 반올림으로 생긴 초과분도 `r`에 넣어 `exp:point_redemption:USDC`로 처리하고 `rev:rounding_dust`와 섞지 않는다. 환불이 없으면 `u ≤ floor(T·c)`라 `x_eff = T·c`가 되어 앞의 기본 식과 같은 값이 나온다(2026-11-05 정정, 개정 이력 참고).
   - **기장 소유**
     - POINT·KRW 다리의 해제(소각) 분개는 **해제 tx(`ReleaseEscrow`, 쌍 #8)만** 기장한다. 키는 `escrow:{escrowId}:release:{asset}`.
     - 정산 tx는 **USDC 판매자 지급 분개 1건만** 기장한다. 차변은 `liab:escrow:USDC`(u_rem)와 `exp:point_redemption:USDC`(r), 카드 결제면 `fx:clearing:USDC`이고 키는 `settlement:{escrowId}:USDC`다.
     - USDC 다리는 해제할 때 분개가 없고 정산까지 `liab:escrow:USDC`에 남는다.
     - 분쟁에서 구매자가 이긴 환불의 역분개 키는 `dispute:{escrowId}:{asset}`이다.
     - 금액이 0인 라인은 생략한다(P2 §9.1).
   - **대사 불변식**: 자산별 Σ(`held`·`frozen`·`disputed`의 `amount − refunded_amount`) + (`released`이면서 아직 정산하지 않은 USDC 다리 잔여) = `liab:escrow:{asset}` 잔액.
   - 속성 시험(무작위 10만 건, 부분 환불 1~5단계 뒤 정산, 2026-11-05 로컬) 결과: 자산별 차변≠대변 0건, `r<0` 0건, `dust ∉ {0,1}` 0건, 음수 잔액 0건. `max(·, u_rem)`를 빼면 8,117건에서 `r<0`이 나와서 이 정의가 필요하다(P2 §8.5.1 시험). 검산 벡터(P2 §8.5.1 V1~V4)는 문서에 결과만 두지 않고 **시험 픽스처로 커밋**한다.
5. **복식 원장**
   - `journal`/`posting` 구조다. 자산(`KRW`/`POINT`/`USDC`)별 차변=대변을 **지연 제약 트리거**로 강제한다. 추가 전용이고, 정정은 역분개로 한다. `idempotency_key`는 유일하다. 계정 잔액은 같은 트랜잭션에서 조건부로 갱신한다.
   - **음수 방지는 ledger 모듈의 계정 유형별 규칙**이다. **이 목록이 정본이고** P2 §9.2는 인용만 한다.
     - `min_balance = 0`: `liab:user_points:*`, `liab:user_usdc:*`, `liab:escrow:*`, `liab:seller_payable:*`, `asset:pg_receivable:*`
     - 하한 없음: `fx:clearing:*`(`fx:clearing:POINT` 포함), `exp:*`, `rev:*`, `asset:payout_marked:*`(`asset:payout_marked:USDC` 포함)
   - `POINT_KRW_RATE`는 **1:1 고정**이고 설정 항목이 아니다.
   - **전역 락 순서**는 `reservation → deal.stock → user_purchase → payment → escrow → ledger 계정(id 오름차순) → order_exchange → order`다(P0 R9). 확정, 환불, 취소, 수령 확인, 반품 요청, 정산 트랜잭션이 모두 이 순서의 부분 수열을 따른다.
   - **계정 잠금은 tx 단위**다. 한 tx가 저널을 여러 건 기장하면 `PostJournalsInTx(tx, journals[])`가 모든 저널의 계정을 모아 `FOR UPDATE ORDER BY id`로 한 번에 잠근다(P0 R10). 저널마다 따로 잠그면 자산별 저널 두 건 사이에서 역순 교착이 생긴다. `40P01`은 조율자가 상한(제안 3회)까지 재시도하고, 교착 주입 시험을 둔다.
   - 확정된 보상은 역분개하지 않으므로(ADR-037) 사용자 포인트 잔액이 음수가 되는 경로가 없다.
   - 공개 `InTx` 시그니처는 `(tx: TxContext, …) => Result<…, LedgerError>`다. 정산 뒤 환수는 M1 범위 밖이다.
6. **seller 역할은 없다**(P0 D11, 단일 판매자 = 운영자). 정산 대상 판매자 계정은 시드 데이터 1~2개이고 온보딩과 KYC는 없다. 정산 "지급"은 모의 표시다.
7. **상품 교환은 독립된 두 흐름으로 표현한다**(U23, 2026-11-05).
   - 교환은 반품 케이스에 연결된 신규 주문(`exchange_of_order_id`)이다. 신규 주문은 **전액을 독립 결제·독립 에스크로**로 보류하고, 원 주문의 반품 줄은 검수에서 환불로 판정된 뒤 **따로 환불**한다.
   - 가격차(신규 > 원이면 순 차액 결제, 신규 < 원이면 순 차액 환불)는 두 흐름의 순 효과일 뿐이고 합산 분개를 만들지 않는다.
   - 원 에스크로는 교환을 요청하면 `held→frozen`이 된다. 환불 뒤 전량이면 `refunded`, **부분이면 `escrow_leg.refunded_amount`를 늘리고 `frozen→held`** 로 재개한다. 그래서 정산 입력은 계속 잔여 다리(결정 4)다.
   - 교환 취소와 검수 `REJECTED`는 반품 거절과 같이 `frozen→held`(기한 재설정)로 간다.
   - **어떤 트랜잭션도 두 에스크로를 동시에 잠그지 않으므로** 전역 락 순서(결정 5)가 그대로 지켜진다.
   - 원 에스크로 잔여분을 신규 에스크로로 바로 넘기는 방식은 두 에스크로를 동시에 잠가야 하고 다리 구성도 맞춰야 해서 쓰지 않았다. 대가는 구매자 자금이 잠깐 이중으로 묶이는 것이다. 자세한 내용은 설계 문서 §5.5에 있다.

## 설계 상세
계정 체계, 대표 분개, 대사 질의는 설계 문서 §9에 있다. 정산 실행에는 외부 호출이 없어서 선점→환산→완료의 두 트랜잭션이면 된다. Phase 6d에서는 온체인 호출이 두 트랜잭션 사이에 들어온다.

## 대안과 기각 이유
- **단식 장부(잔액 컬럼만)**: 감사와 대사를 할 수 없다.
- **정산 시점의 최신 환율**: 결제 시점 환율 고정(ADR-011)과 맞지 않는다.
- **자동 확정 없음**: 에스크로가 영원히 열려 있게 된다.
- **분쟁 자동 판정**: 모의 규모에는 과하다.

## 결과
- 얻는 것: 결제→에스크로→정산을 재현할 수 있고, 환율 고정을 감사할 수 있고, 자산별 균형이 보장된다.
- 치르는 것: 원장 지연 제약 트리거(raw SQL)와 계정 체계를 관리해야 한다. 시간 설정이 실제값과 압축값 두 벌이 된다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 기한 값이 현실과 다름 | 설정으로 빼고 시간 압축, 운영해 보고 조정 |
| 원장 불균형 | 트리거, 대사 잡, 경보(ADR-028 심각도 S1 후보) |
| 반올림 불일치 | 환산 함수 하나 + 속성 시험 |
| P1 원장 모델과 어긋남 | 접점 계약(설계 문서 §12.2) 협의 |
| 교환 신규 결제가 환불보다 먼저라 구매자 자금이 잠깐 이중으로 묶이고, 잔액이 모자라 교환이 실패 | 화면에 "필요 금액 = 신규 총액(환불은 검수 뒤)"을 적는다. `PAYMENT_EXPIRED`면 원 에스크로를 재개한다. 이월 방식은 재검토 조건으로 둔다 |

## 검증 방법
AC-C17~C19: 에스크로 동시 전이, 전 과정 재현, 분개 균형과 시산표 0. 환산 속성 시험. 3차 검토에서 더한 항목(P2 §19.1):
- AC-C45: 환불 in-flight 중 해제·수령 확인·분쟁 경합
- AC-C46: 교착 주입
- AC-C48: 취소와 수령 확인의 직렬화
- AC-C49: 반품 요청 대 자동 해제
- AC-C50: 분쟁 대 반품
- AC-C52: 정산 검산 픽스처

## 실서비스라면
법적 에스크로·정산 규정, 분쟁 SLA, 정산 주기, 회계 시스템 연동.

## 재검토 조건
교환 신규 결제의 이중 점유가 시연에서 문제가 될 때(에스크로 이월 방식을 다시 본다). P1 원장과 충돌할 때. 정산 뒤 환수 요구가 생길 때. 자동 확정 기한을 바꿔야 할 때.

## 관련 ADR
ADR-011, ADR-016, ADR-021, ADR-025, ADR-026, ADR-028, ADR-037, ADR-038, ADR-039, ADR-041, ADR-048

## 개정 이력
- 2026-11-05: 사용자 일괄 확정(U1)으로 Accepted. U10(자동 확정 7일), U23(교환을 두 독립 흐름으로), 3차 검토(조율자, 환불 진행 표식 R11, 다중 저널 일괄 잠금 R10)를 반영했다.
- 2026-11-05: 결정 4의 정산 식을 정정했다. 이전 문안은 `net = floor(gross_rem·(10000−bps)/10000)`이었고 "환불이 없으면 앞의 식과 같은 수치"라고 적었는데, 그 문안으로는 사실이 아니었다. 재검산에서 환불 없는 정산 1만 6,668건 가운데 6,138건이 `net`과 `dust`에서 1씩 어긋났다. 유리수 `x_eff`에서 한 번만 내리는 지금 식은 같은 재검산에서 불일치가 0건이다.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 상태 줄의 확정 설명과 결정 4 본문의 정정 설명을 이 절로 옮겼다. 원장 공개 함수 목록에 `PostJournalsInTx`를 더했다(P0 §2.4 쌍 #3·#7·#8·#9와 R10이 이미 이 이름을 쓴다). 결정 7이 6보다 앞에 있던 배치를 번호 순서로 바로잡았다(번호는 그대로). 위험 표의 "S1 후보"가 구현 단계 S1이 아니라 ADR-028의 사고 심각도라는 것을 밝혀 적었다.
