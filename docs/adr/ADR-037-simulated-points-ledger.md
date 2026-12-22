# ADR-037: 모의 포인트 원장은 복식·추가 전용이고, 보상은 PENDING에서 확정 또는 박탈로 간다
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 아직 구현하지 않았다. `ledger` 모듈과 POINT 계정은 Phase 3에서 먼저 만들고, 이 ADR의 `reward` 상태 머신과 `EligibilityPolicy`는 Phase 2(구현 순서상 바둑 계열, 가장 뒤)에서 그 위에 더한다.
- 근거: ADR-009(보상 상태)·017(DB 규약)·021(동시성)·025(쓰기는 tx)·026(데이터 보호)·015(모의 면책)
- 구현 순서(P0 D24·D25): `ledger`는 Phase 3에서 도입한다. Phase 3의 포인트 출처는 첫 로그인 지급, 관리자 지급, USDC→POINT 교환이다(P0 §1.4 G1·§2.5, [ADR-048](ADR-048-mock-currency-and-mixed-payment.md)). 이 ADR의 바둑 보상은 구현 순서상 마지막 출처이고 `exp:points_issued` 계정으로 구분한다.
- **원장 정본**: 스키마(`account`·`journal`·`posting`·`account_balance`, 다중 자산, 지연 제약 트리거)는 [ADR-040](ADR-040-escrow-settlement-and-ledger.md)이 소유한다. 이 ADR은 그 위의 POINT 자산 규칙과 보상(`reward`) 상태 머신만 정한다(P0 D20, [phases/00 §2.5](../design/phases/00-platform-evolution.md)).
- 관련 문서: [phases/01-baduk.md](../design/phases/01-baduk.md) §10~11

## 맥락
대국 보상은 "포인트"로 주지만 모의 재화라 실제 가치가 없다(ADR-015 면책). 그래도 뒤 단계(상거래, 결제)가 같은 원장 패턴을 쓰므로 정합성을 제대로 갖춘 구조로 만든다.

## 결정
1. 원장은 복식 기장, 추가 전용이다(ADR-040). 모든 분개(`journal`)는 `posting`의 자산(`POINT`)별 차변 합과 대변 합이 같다. 수정과 삭제는 막는다(DB 권한, 트리거, 시험). POINT 계정은 `liab:user_points:{uid}`(사용자 보유, `min_balance = 0`)와 `exp:points_issued`(발행처, 하한 없음)다.
2. 보상은 `reward` 상태 머신으로 관리한다: `PENDING → CONFIRMED / FLAGGED → (수동) CONFIRMED / REVOKED`.
   - 보상 행은 `ledger`가 `game.finished`를 소비해 `EligibilityPolicy`로 판정한 뒤 만든다. `EligibilityPolicy`는 ledger 소유이고, 입력은 `game.finished` 페이로드와 ledger 자신의 `reward` 표다. 행을 만들면 `reward.pending_created`를 발행하고, 분석은 이 이벤트를 구독한다.
   - 원장 기장은 `CONFIRMED` 전이(`PENDING→CONFIRMED` 또는 `FLAGGED→CONFIRMED`)와 같은 트랜잭션에서 일어난다. 분석 완료 트랜잭션이 `ledger.ConfirmRewardInTx` / `FlagRewardInTx`(`rewardId` 키, 색별 판정)를 호출하는 B12 허용 쌍 #6(`analysis`→`ledger`)이다.
   - `REVOKED`는 `PENDING`/`FLAGGED`를 무효로 할 뿐 기장이 없고, `CONFIRMED`는 종결이다. 확정된 보상을 나중에 역분개하는 경로는 두지 않는다.
3. 분개는 멱등 키(`reward:{rewardId}:confirm`)로 한 번만 기장한다. 같은 이벤트가 다시 오거나 분석이 중복돼도 잔액은 한 번만 움직인다.
4. 잔액은 `ledger.account_balance`다(같은 트랜잭션의 조건부 갱신, ADR-040). 표시용 사본 `ledger_read.balance_view`는 이벤트로 갱신한다. 정합성 점검 잡이 `posting` 합계와 대조하고, 어긋나면 지표와 경보로 알린다.
5. 모든 화면과 API에 "모의 포인트, 실제 가치 없음"을 반드시 표기한다(ADR-015).
6. 보상 자격(어뷰징 방지)은 서버 규칙이고 `ledger`의 `EligibilityPolicy`가 소유한다. `game`(L3)은 `ledger`(L4)를 호출할 수 없기 때문이다.
   - 조건: 로그인 사용자끼리 둔 레이팅 대국, 색당 최소 수, 일일 한도, 같은 상대 반복 한도, 승자만 보상(패자 0), scoring 시한 경과를 거친 대국 제외.
   - 입력: `game.finished` 페이로드(레이팅 여부, 색별 수 수, 종료 사유, scoring 시한 경과 횟수, 참가자 `userId`와 로그인 여부)와 ledger 자신의 `reward` 집계.

## 설계 상세
보상 상태 머신, 시퀀스, 점검 쿼리는 [phases/01-baduk.md](../design/phases/01-baduk.md) §10~11이, 원장 테이블은 [phases/02-commerce.md](../design/phases/02-commerce.md) §9(ADR-040)가 정본이다.

## 대안과 기각 이유
- **`balance` 컬럼 하나만 갱신**: 이력·감사·되돌리기가 어렵고, 경합할 때 정합성이 깨지기 쉽다.
- **원장 표 없이 이벤트 소싱만**: 잔액 질의가 복잡해진다. 이 도메인에서는 복식 원장이 표준이다.
- **분석 전에 바로 확정**: 부정한 보상이 먼저 나가고 되돌리기 어렵다. ADR-009의 `PENDING` 단계를 유지한다.

## 결과
- 얻는 것: 감사할 수 있고 되돌릴 수 있는 포인트. 뒤 단계(결제, 정산, 에스크로)가 같은 원장 패턴을 다시 쓴다.
- 치르는 것: 분개·전기·보상 상태 세 층을 관리해야 하고, 점검 잡과 모의 표기 의무가 따른다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 불균형 거래 | 트랜잭션 안에서 합계 0 검증, 지연 제약과 점검 잡 |
| 이중 지급 | 멱등 키 유일 제약, `reward` 상태 CAS |
| 박탈 후 잔액이 음수가 됨 | 생기지 않는다. 기장은 `CONFIRMED` 전이와 같은 트랜잭션에서만 일어나므로 보류·박탈된 보상에는 기장이 없고 `min_balance = 0`과 부딪히지 않는다 |
| 실제 가치로 오해 | 모의 표기 의무, POINT를 밖으로 바꾸거나 출금하는 기능 없음(USDC→POINT 단방향 교환만, ADR-048) |

## 검증 방법
동시 확정 경합, 재전달 멱등, 불균형을 넣었을 때 점검 잡이 잡아내는지, REVOKED는 기장이 없는지(합계 불변), `reward.pending_created` 뒤에만 분석 작업이 생기는지, 색별 판정 전이.

## 실서비스라면
실제 결제 원장은 외부 PG 대사, 이중 승인, 규제 보고를 갖춘 별도 시스템으로 둔다.

## 재검토 조건
포인트를 밖으로 바꾸거나 출금해 달라는 요구가 생길 때. 처음에 적었던 두 조건은 이미 정리됐다. "상거래 원장과 통합 요구가 생길 때"는 D20에서 `ledger` 모듈 하나가 다중 자산 원장을 소유하기로 하면서(ADR-040) 해소됐고, "포인트 소비처가 생길 때"는 혼합 결제가 소비처가 되면서 충족됐다(ADR-040·ADR-048이 같은 원장 위에 정의한다).

## 관련 ADR
ADR-009, ADR-015, ADR-017, ADR-021, ADR-025, ADR-026, ADR-036, ADR-040, ADR-048

## 개정 이력
- 2026-11-04: 최초 작성(Proposed).
- 2026-11-05: U1 사용자 일괄 확정으로 Accepted. 구현 순서(D24·D25)를 적어 `ledger`는 Phase 3에서 먼저 들어오고 바둑 보상은 마지막 포인트 출처라고 밝혔다.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 상태 줄의 확정 설명을 개정 이력으로 옮기고 "결정 (제안)" 제목을 "결정"으로 고쳤다. 재검토 조건의 "상거래 원장(ADR-038 계열)과 통합"은 ADR-038이 재고 선점 문서라 가리키는 대상이 틀렸고, D20으로 이미 한 원장(ADR-040)이 됐으므로 해소된 조건으로 옮겼다. 관련 ADR에 본문이 기대는 ADR-040·048을 더했다. 2차 점검에서 구현 순서 줄의 포인트 출처에 관리자 지급(`AdminGrant`)을 더했다. P0 §2.5의 자산 출처 표가 지급·관리자 지급·교환·바둑 보상 넷을 든다.
