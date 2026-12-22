# ADR-038: 재고 선점과 Redis의 역할(두 게이트, 구매 확정 동기 갱신)
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 아직 구현하지 않았다. Phase 3에서 만든다. Redis, `deal`·`order` 모듈, B12 허용 목록 `modules/tx-pairs.json`은 아직 저장소에 없다.
- 근거: ADR-010(재고 정합성)을 구체화하고 한 군데를 조정 / Phase 3 DoD(초과 판매 0 + 부하 결과) / 로컬 사전 시험(Redis 8.10.3·PostgreSQL 18, 2026-11-04)
- 구현 순서(P0 D24): Phase 3(순서 2). `inventory` 약정은 6c 전까지 꺼 둔다(`INVENTORY_EARMARK=off`, P0 §1.4 G5). 결제 TTL의 `method`는 `ledger`/`card_test`다(ADR-048).
- 관련 문서: [design/phases/02-commerce.md](../design/phases/02-commerce.md) §3~§4, ADR-005·020·021·024·025

## 맥락
ADR-010은 Redis Lua로 선점하고, 확정은 outbox 소비자가 **비동기로 차감**한다고 적었다. 이 구조에서는 DB가 "초과 확정"을 원자적으로 거절할 수 없다. 소비자가 늦게 두 번 차감하거나 Redis 값이 틀려도 DB는 그대로 받아들인다. 그러면 "초과 판매 0건"의 근거가 앱 로직에만 남는다. 게다가 구매 확정은 주문·결제·원장·에스크로를 함께 바꿔야 해서 모듈 경계 문제도 생긴다.

## 결정
1. **두 게이트로 역할을 나눈다.** Redis `avail`(Lua 원자)은 몰려드는 요청을 DB 앞에서 거르는 **빠른 게이트**다. Postgres `deal.stock`의 `CHECK (confirmed >= 0 AND confirmed <= total)`와 조건부 UPDATE는 **하드 게이트**다. 초과 판매를 막는 근거는 하드 게이트다.
2. **재고 확정 수량은 구매 확정 트랜잭션 안에서 바로 갱신한다**(ADR-010 조정). 소비자는 읽기 모델, Redis 확정 동기화, 알림을 맡는다.
3. **Redis 스크립트는 4종**(`reserve`, `confirm`, `release`, `restock`)이고 모두 멱등으로 만든다. 시간 판정은 스크립트 안에서 `TIME`으로 한다. 키는 딜 단위 해시 태그 `{deal:<id>}`로 묶는다. `restock`은 **출고 전 취소로 되돌아온 확정 수량**을 복원한다(멱등 키 `restock:<orderId>`).
4. **키가 없으면 fail-closed.** Redis가 유실된 직후 구매가 새어 나가지 않게 한다. 복구는 PG 기준 자동 재구성으로 한다. 순서 규칙은 두 가지다(2026-11-05 3차 검토 C7).
   - 만료 스윕은 PG `active→expired` CAS를 커밋한 **뒤에만** `release.lua`를 부른다. 순서를 뒤집으면 같은 예약의 확정과 복원이 겹친다.
   - 대조 잡이 `avail` 불일치를 찾으면 제자리에서 고치지 않는다. **`rebuilding`으로 구매를 막은 재구성으로만** 고친다. 막지 않고 고치면 계산과 쓰기 사이에 들어온 `reserve`를 덮어쓴다.
5. **끝난 예약은 되살리지 않는다.** 만료되거나 해제된 예약에 늦은 결제가 오면 새 예약을 만들거나 환불한다. 그래서 I3·I4에 예외가 없다.
6. 구매 확정은 여러 모듈을 한 트랜잭션에 묶어야 하므로 **`*InTx` 공개 usecase**를 쓴다. 규칙의 정본은 [ADR-030](ADR-030-service-boundary-criteria.md)과 [phases/00 §2.4](../design/phases/00-platform-evolution.md)(경계 규칙 **B12**)다. 이 경로가 쓰는 허용 쌍은 다음과 같다.
   - #2: order→deal `ConfirmStockInTx`, 직접 호출
   - #3: order→ledger `PostJournalsInTx`, 직접 호출(`PostJournalInTx`는 길이 1인 특수형)
   - #4: order→payment `RecordPaymentInTx`, **order가 소유한 포트로 의존 역전**
   - #5: order→escrow `HoldInTx`, 의존 역전

   조율자는 `order.ConfirmPurchase` 하나이고 `uow.run`을 중첩하지 않는다.
7. **타임딜 총량은 풀필먼트 약정 상한을 넘을 수 없다.** 이 규칙은 상거래(`deal`)가 지킨다.
   - 딜을 게시할 때 `deal_read.sku_capacity`로 1차 검증한다. 이 값은 inventory의 `inventory.earmark_changed` 이벤트로 유지한다.
   - 최종 판정은 `inventory`의 약정 조건부 UPDATE(`allocated + earmarked ≤ available`)가 한다. `deal`은 `inventory`를 동기 호출하지 않는다(층 규칙).
   - 게시는 `draft→publishing→scheduled`(약정 승인 뒤)로 가고, 거절되면 `draft`로 돌아간다.
   - 약정 해제는 딜이 `settled`가 될 때 **`total − confirmed`만** 한다. 팔린 수량의 약정은 `order.paid` 소비가 쓴다.
8. 시험용으로 `PostgresRowLockReservation`을 만들어 **같은 부하에서 Redis 방식과 비교**한다(ADR-010이 요구한 증명).

## 설계 상세
- 불변식
  - (I1) `confirmed ≤ total`(DB)
  - (I2) `confirmed + Σ활성 예약 ≤ total`(빠른 게이트, 대조로 점검)
  - (I3) 예약은 확정과 만료/해제 중 하나로만 끝나고 되돌아오지 않는다(CAS)
  - (I4) 복원은 예약당 최대 1회
- 확정 결과는 셋이다.
  - `Confirmed`
  - `AlreadyConfirmed`: 같은 예약·주문을 또 확정하려 한 경우. NOOP이고 **결제를 취소하면 안 된다**.
  - `Exhausted`: 재고 소진. 롤백하고, 카드 결제는 `refund_pending`을 거쳐 PG에서 취소한다.
- **결제 환불 상태**는 `approving → refund_pending → refunding`으로 간다. `refunding`에서 일시 실패하면 `refund_pending`으로 돌아가 재시도하고(횟수 상한), 영구 실패는 `refund_failed`(수동 처리 큐와 경보)로 보낸다. `refunding → approved` 전이는 없다. 활성 결제 유일 인덱스에는 `refund_pending`, `refunding`, `refund_failed`도 들어간다. 웹훅과 대사 경로는 inbox `claim_token`과 payment `version` CAS로 순서를 맞춘다.
- 확정 tx의 행 잠금 순서는 전역 규약 `reservation → deal.stock → user_purchase → payment → escrow → ledger 계정(id 오름차순) → order_exchange → order`다(ADR-040 결정 5, P0 R9). 환불·취소·수령 확인·정산 tx도 이 순서의 부분 수열을 따른다. 다리별 저널의 계정은 `PostJournalsInTx`가 tx 단위로 한 번에 잠근다(P0 R10). 예약이 없는 교환 신규 주문은 `ConfirmStockInTx` 대신 `order_exchange` 행 잠금(`awaiting_payment` 조건)과 payment 행 CAS로 순서를 맞춘다(P2 §4.7).
- 예약은 응답하기 전에 PG에 영속 기록한다. Redis에만 있는 예약은 아직 누구에게도 약속하지 않은 것이라 회수해도 안전하다.
- 재구성 순서: 구매 차단 → PG의 `total`, `confirmed`, 활성 예약으로 `avail`·`res`·`exp`·`user` 재작성 → 차단 해제. 유실 시점에 PG에 아직 기록되지 않은 예약은 사라진다. 영향은 응답을 받지 못한 구매자에게만 간다.
- 로컬 사전 시험 결과(합격선 아님, 참고값). ADR-050 증거 규칙상 재현 스크립트 없이 결과만 남아 있으므로 참고값으로만 쓴다.
  - 재고 100, 동시 5,000명 → OK 100 / SOLD_OUT 4,900
  - 같은 멱등 키 500회 → 예약 1
  - 개인 한도, 복원 20회 동시, 확정 대 해제 경합 → 모두 의도대로
  - PG 하드 게이트, 재고 100·동시 3,000건 → 확정 100. 조건 없는 UPDATE는 CHECK가 막았다
  - 핫 로우 확정 처리량 약 590 tps(성공이 이어진 구간, WSL2·도커 볼륨)

  **이 처리량은 `stock` 행 하나만 갱신한 값이다. 결제·에스크로·원장·주문을 포함한 전체 확정 경로는 재지 않았다.** 모든 구매 확정이 같은 시스템 계정(`liab:escrow:*` 등)의 잔액 행을 갱신하므로 전역 핫 로우도 있다. 필요하면 샤드 계정으로 나눈다(L1 전체 경로 결과를 보고 판단).

## 대안과 기각 이유
- **ADR-010 원안(비동기 차감)**: DB가 초과 확정을 거절하지 못한다.
- **PG 행 잠금만**: 정합성은 단순하지만 몰릴 때 PG가 부하를 그대로 받는다. 시험 L9로 수치를 비교하고, 이점이 없으면 이 ADR을 다시 본다.
- **사가(단계별 tx + 보상)로 구매 확정**: 정합성이 약하고 보상 경로가 늘어난다. 한 트랜잭션이 더 단순하다.
- **Redis를 정본으로**: 유실되면 복구 근거가 없다(ADR-010에서 기각).

## 결과
- 얻는 것: 초과 판매 방지를 DB 제약으로 증명할 수 있다. Redis는 성능 계층으로만 남고, 장애가 나면 fail-closed로 막는다.
- 치르는 것: 구매 확정 경로가 모듈을 가로지르는 예외(B12 허용 쌍)를 쓴다. `…InTx` 공개 함수와 허용 목록(`tx-pairs.json`)을 관리해야 한다. 재고가 크면 핫 로우 때문에 샤딩이 필요하다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| B12 예외가 퍼짐 | 허용 쌍 표로 고정(P0 §2.4), 목록 밖 호출은 CI가 막음, 쌍마다 원자성 계약 시험 |
| 큰 재고의 핫 로우, 시스템 계정 핫 로우 | `stock_shard`와 샤드 계정으로 분할(미결, 전체 경로 L1 결과 뒤) |
| Redis가 너무 많이 선점해 확정 거절이 늘어남 | 대조와 재구성, 지표 `pf_purchase_confirm_total{result=rejected_stock}` |
| TTL 오설정 | 결제 시간을 잰 뒤 보정(제안: 포인트 60초, 카드 10분) |

## 검증 방법
Phase 3 DoD: k6 L1~L10(설계 문서 §4.9), 불변식 위반 0, 초과 판매 0. 카오스 시험은 Redis 유실, api 강제 종료, 확정 중 DB 단절, **교정 중 동시 reserve(AC-C47)** 를 다룬다. 만료 스윕 순서를 일부러 뒤집은 변형이 (I2) 위반으로 잡히는지 보고 가드가 실제로 동작하는지 확인한다. 사전 시험 수치는 결과만 남아 있으므로 3-B에서 시험 코드로 다시 써서 커밋한다.

## 실서비스라면
Redis 복제와 센티넬, 재고 샤딩, 대기열(번호표), 결제 수단별 TTL 분포에 맞춘 설정.

## 재검토 조건
L9에서 Redis 방식의 이점이 없을 때. 초과 판매가 1건이라도 생길 때. 핫 로우가 실제 병목이 될 때.

## 관련 ADR
ADR-005, ADR-006(ADR-031로 대체), ADR-010, ADR-020, ADR-021, ADR-024, ADR-025, ADR-030, ADR-048, ADR-050

## 개정 이력
- 2026-11-05: 사용자 일괄 확정(U1)으로 Accepted. 3차 검토 C7을 반영해 만료 스윕과 교정의 순서 규칙(결정 4)을 더했다.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 상태 줄의 확정 설명을 이 절로 옮겼다. 결정 6의 쌍 #3 참여 함수를 `PostJournalInTx`에서 `PostJournalsInTx`로 고쳤다. P0 §2.4 허용 쌍 표와 R10(다중 저널 일괄 잠금)이 이미 그렇게 바뀌어 있었다. 2차 점검에서 관련 ADR의 ADR-006에 ADR-031로 대체됐다고 표시했다.
