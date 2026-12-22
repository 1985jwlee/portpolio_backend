# ADR-048: 모의 통화(USDC·POINT)와 첫 로그인 지급, 단방향 교환, 혼합 결제, 선택적 Solana 지갑
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 아직 구현하지 않았다. 지급·교환·혼합 결제·최소 escrow는 Phase 3(3-C1~3-C3)에서, `identity.wallet_link`와 devnet 시연은 Phase 6d에서 만든다. 지금 저장소에는 `ledger`·`payment`·`pricefeed` 모듈이 없다.
- 근거: 2026-11-04 사용자 결정("자산은 USDC", 첫 로그인 USDC 10,000 + POINT 1,000(당초 안이고 이후 바뀐 내용은 개정 이력 참고), 혼합 결제는 포인트를 먼저 차감한 뒤 USDC, Solana 지갑은 선택). ADR-011(정산 통화 USDC), ADR-015(모의 면책), ADR-037(포인트 원장), ADR-040(원장·정산), ADR-041(시세·견적). 로컬 검산 스크립트(아래 "검산").
- 관련 문서: [phases/02-commerce](../design/phases/02-commerce.md) §6.1.1·§6.6.1·§7.1·§8.2.1·§8.5.1·§9.1~§9.3, [phases/00](../design/phases/00-platform-evolution.md) §1.4 G1·G3·G15, §7.3, §16 U24~U29

## 맥락
기존 설계에서 USDC는 판매자 정산 통화였을 뿐 구매자가 들고 있는 자산이 아니었다. POINT는 바둑 보상으로만 생기는 재화였다. 구현 순서가 바뀌어 바둑이 맨 마지막이 되면서(D24) 타임딜에서 쓸 포인트가 나올 곳이 없어졌다.

사용자는 이 문제를 이렇게 풀기로 했다. 구매자도 **모의 USDC를 보유**하고, **포인트**는 별도의 플랫폼 크레딧으로 물건을 살 수 있다. 실제 Solana 지갑은 **선택 사항**이고, 연결하면 devnet 에스크로를 시연해 볼 수 있다.

## 결정
E1·E2·E3·E6은 사용자가 2026-11-04 대화에서 정한 값이고, 나머지는 그 결정을 구현할 수 있게 채운 제안이다. 본문의 `E1`~`E8`은 이 ADR의 결정 번호이며 phases/00 §2.4의 CQRS 예외 `X1`·`X2`와 관계없다.

- **E1 첫 로그인 지급**: GitHub로 로그인한 사용자가 처음 지급을 청구하면 **POINT 100,000**을 한 번 받는다. 익명 세션은 받지 못하고 사용자당 1회다. 당초 안은 모의 USDC 10,000 + POINT 1,000이었는데, 2026-11-05 개정 1에서 POINT 1,000만으로 줄였다가 같은 날 **개정 2에서 100,000으로 올렸다**(U27).
  - USDC는 원장에서 고정액으로 자동 지급하지 않고 테스트넷 환경에 따라 공급한다. 설정 `WELCOME_GRANT_USDC_MICRO`는 환경마다 값이 다르다(로컬·시험은 시험용 값, 라이브 기본 0). 지갑을 연결한 사용자는 6d 경로로 devnet 토큰을 받는다. 기본은 사이트가 발행하는 `tUSDC`이고, `SETTLEMENT_MINT`를 Circle devnet USDC로 바꾸면 사용자가 Circle faucet으로 받은 토큰을 쓴다(U28, 아래 "선택적 Solana 지갑"). POINT만으로도 결제할 수 있고, 혼합 결제와 교환 설계는 그대로 둔다.
  - **Phase 3 범위(2026-11-05 사용자 결정 D1)**: 이 D1은 3차 검토 항목 번호라 P0 결정표의 D1(모듈러 모놀리스 유지)과 다르다. 이 ADR에서 D1은 모두 이 결정을 가리킨다. Phase 3은 **POINT 단독 결제로 DoD를 닫는다**. USDC 다리, USDC→POINT 교환, 혼합 결제 코드는 Phase 3에서 만들고 로컬·시험 환경(`WELCOME_GRANT_USDC_MICRO > 0`)에서 시연한다. 라이브에 여는 것은 **6d의 devnet 입금→원장 반영 브리지(`UsdcDepositBridge`)가 생긴 뒤**다. 그 전 라이브에는 `liab:user_usdc`에 들어올 출처가 없기 때문이다. 스위치는 설정 `USDC_LEG_ENABLED`이고 라이브 기본값은 off다. 라이브에서 100,000원을 넘는 상품은 숨기거나 'USDC 입금 후 구매 가능'으로 표기한다. U24(원장 USDC 고정 지급 없음)와 U26(교환 무제한)은 바뀌지 않는다.
  - 지갑 없는 라이브 사용자에게 USDC를 어떻게 줄지는 2026-11-05 사용자 결정으로 정리했다: '지갑이 없으면 애초에 연결하지 못하니(=USDC 를 받을 수 없으니) 지갑 연결을 유도하고, 지갑 없는 사용자에게는 POINT 로 물건을 구매하는 경험을 준다.'
    1. 지갑 없는 사용자는 USDC를 받지 않는다. 원장 USDC 지급, 관리자 지급, USDC 지급액 상향은 채택하지 않았다(POINT 지급액 상향은 U27 (c)로 채택).
    2. 화면에서 지갑 연결을 안내하고 유도한다. 연결하면 6d의 devnet USDC 경로를 쓴다.
    3. 지갑 없는 사용자에게는 POINT 단독 결제가 핵심 구매 경험이다. 그래서 시드 상품 가운데 POINT 100,000 안에서 살 수 있는 상품이 많아야 한다(U27, 아래 "시드 상품").
  - 사용자당 1회는 `ledger.grant`에 사본으로 둔 **불변 `github_id`**의 `UNIQUE (github_id, kind)`로 강제한다. 사용자 삭제는 소프트 삭제(톰스톤)라서 탈퇴 후 다시 가입해도 또 받을 수 없다. 분개 멱등 키는 자산별로 `grant:welcome:{userId}:{asset}`이다.
- **E2 포인트 출처**: ① 첫 로그인 지급과 관리자 지급(데모) ② **USDC→POINT 단방향 교환** ③ 바둑 보상(Phase 2, 구현 순서상 마지막 출처). POINT→USDC 환전은 **없다**. POINT는 플랫폼 크레딧이다.
- **E3 혼합 결제**: 상품 가격은 KRW다. 주문 합계에서 **POINT를 먼저 차감**하고, 남은 KRW 몫은 **결제를 시작할 때 고정한 시세 스냅샷**으로 USDC로 환산해 낸다. 1 POINT = 1 KRW이고 `POINT_KRW_RATE`는 **1:1 고정**이라 설정 항목이 아니다. 포인트 사용은 `usePoints` 토글로 끌 수 있고 기본은 켜짐이다. 카드(테스트) 결제는 KRW 단일 다리로 된 별도 수단이고 포인트와 섞지 않는다.
- **E4 환불**: **다리(leg)별로 원래 자산으로** 돌려준다. POINT는 POINT로, USDC는 **낸 USDC 수량 그대로** 돌려주며 새 환율로 다시 환산하지 않는다. 부분 환불은 다리별 KRW 가치에 비례해 나누고 나머지는 USDC 다리에 붙이는 결정적 규칙을 쓴다.
- **E5 에스크로·정산**: 에스크로는 다리별로(`liab:escrow:POINT`, `liab:escrow:USDC`) 보류하고 한 주문으로 묶는다. 해제하면 **판매자 정산은 USDC**로 한다. 부분 환불이 있었으면 **잔여 다리**가 정산 입력이다: `gross_rem = max(floor(T_rem·10¹⁴/rate), u_rem)`, `r = gross_rem − u_rem ≥ 0`(ADR-040 결정 4). Phase 3의 에스크로는 hold / release / refund만 있는 최소형이고, 분쟁·동결·정산은 Phase 5에서 붙인다. POINT 다리의 가치는 결제 시작 스냅샷으로 USDC로 환산해 **플랫폼이 부담**한다(`exp:point_redemption:USDC`).
- **E6 Solana 지갑은 선택**: 서명 챌린지를 통과한 공개키를 `identity.wallet_link`에 연결한다. 지갑이 없어도 POINT 단독 구매는 된다. 라이브에서 USDC 다리가 필요한 구매는 D1에 따라 6d 브리지 전까지 막힌다. devnet 에스크로 시연(소액)은 지갑을 연결한 사용자만 해 볼 수 있다. **원장의 모의 USDC 잔액은 온체인 잔액이 아니다.** 라이브에서 원장에 USDC가 들어오는 출처는 연결 지갑의 devnet 입금을 원장에 반영하는 6d의 `UsdcDepositBridge` 하나뿐이다.
- **E7 남용 방어**: 지급은 로그인 사용자만, 사용자당 1회로 제한한다. 총 발행 상한은 U25에 따라 최대치라서 구조 방어로만 남는다(아래 "첫 로그인 지급"). 교환과 지급에는 전용 속도 제한 등급을 두고, 모든 금액에 "모의"를 표시한다.
- **E8 Phase 3에 최소 `pricefeed`**: USDC 다리에는 환율이 필요하다. 그래서 Phase 3에서 **고정 환율 소스**(`FixedRateSource`, 설정 `DEMO_USDC_KRW_RATE_E8`)로 스냅샷을 만든다. Phase 5가 실제 시세 소스와 검증기를 같은 수집기에 붙인다(P0 §1.4 G3 개정).

## 설계 상세

### 자산과 계정 (원장 단일 모듈, 분개는 자산별로 차변=대변)
| 계정 | 유형 | 자산 | 하한 | 의미 |
|---|---|---|---|---|
| `liab:user_points:{uid}` | 부채 | POINT | 0 | 사용자 포인트 |
| `liab:user_usdc:{uid}` | 부채 | USDC | 0 | 사용자 **모의** USDC |
| `exp:demo_grant:POINT` · `exp:demo_grant:USDC` | 비용 | POINT·USDC | 없음 | 데모 지급(첫 로그인·관리자)으로 발행한 몫 |
| `exp:points_exchanged:POINT` | 비용 | POINT | 없음 | 교환으로 발행한 포인트 |
| `rev:point_exchange:USDC` | 수익 | USDC | 없음 | 교환에 쓰인 USDC |
| `liab:escrow:POINT` · `liab:escrow:USDC` (· `liab:escrow:KRW`) | 부채 | 각 자산 | 0 | 에스크로 보류 |
| `fx:clearing:POINT` | 자산 | POINT | 없음 | 해제된 포인트를 소각하는 청산 계정 |
| `exp:point_redemption:USDC` | 비용 | USDC | 없음 | POINT 다리 몫을 USDC로 정산할 때 플랫폼이 부담한 금액 |
| `asset:payout_marked:USDC` | 자산 | USDC | 없음 | 모의 지급 표시(정산 지급 완료 처리) |
| `liab:seller_payable:{sid}:USDC` · `rev:platform_fee:USDC` · `rev:rounding_dust:USDC` | 부채·수익 | USDC | 지급채무 0 / 수익 없음 | 정산 |

하한(`min_balance`)은 [ADR-040](ADR-040-escrow-settlement-and-ledger.md) 결정 5 한 곳에서만 정한다(`liab:user_usdc:*`도 포함).

### 환산 규칙 (정수 연산, `rate_e8` = KRW/USDC ×10⁸, 임의 정밀도)
```
buyerUsdcMicro(R)  = floor( R × 10^14 / rate_e8 )                       // 구매자 USDC 다리, 내림(구매자에게 불리하지 않음)
sellerGrossMicro(T)= floor( T × 10^14 / rate_e8 )                       // 정산 총액 (T = 주문 KRW 합계)
pointRedemption r  = sellerGrossMicro(T) − buyerUsdcMicro(T − P)        // 플랫폼 부담, 항상 ≥ 0
exchangeCost(K)    = ceil( K × 10^14 / rate_e8 )                        // 포인트 K를 사는 데 드는 USDC, 올림
```
- 구매자 다리는 **내림**, 교환은 **올림**이라 방향이 다르지만 서로 어긋나지 않는다. 교환 경로 비용 `ceil(K·c)`는 직접 USDC로 K원어치를 내는 비용 `floor(K·c)`보다 작지 않다. 그래서 **같은 스냅샷에서는 교환해서 포인트로 사는 쪽이 직접 USDC로 사는 쪽보다 싸지 않다.** 차익이 없고 차이는 1 micro-USDC 이하다. 이 보장은 **같은 스냅샷 안에서만** 성립한다. 스냅샷이 다르면 시세 이동으로 차익이 생길 수 있어서 교환 견적 만료와 상한으로 제한한다.
- 정산 총액, 수수료, dust는 ADR-040의 정의를 그대로 쓴다(`net`·`fee`는 각각 floor, `dust = gross − net − fee ∈ {0,1}`).

### 첫 로그인 지급 (E1)
- `ClaimWelcomeGrant`(ledger usecase, `POST /api/ledger/welcome-grant`, 로그인 필요)는 한 트랜잭션에서 자산별 분개를 기장하고 `ledger.grant` 행(`UNIQUE (github_id, kind)`)을 만든다. 분개는 POINT 1건이고, `WELCOME_GRANT_USDC_MICRO` > 0인 환경에서만 USDC 1건을 더한다(저널 키 `grant:welcome:{userId}:{asset}`). 이미 받은 사용자가 다시 부르면 **같은 응답을 재생**한다(멱등).
- 지급은 사용자 생성 tx와 분리한 **멱등 별도 tx**다. 로그인 직후 웹앱이 호출하고 기존 사용자도 같은 경로를 쓰기 때문에 생성 tx에 묶을 수 없다. 발행 이벤트 `ledger.demo_granted`는 **자산별 1건**(asset 단수)이고 같은 tx에서 outbox로 발행한다.
- 웹앱이 로그인 직후 한 번 자동으로 호출한다. M1 이벤트를 바꾸지 않아도 기존 사용자가 같은 경로로 받는다. 금액은 설정으로 정한다. `WELCOME_GRANT_POINT=100000`이고, `WELCOME_GRANT_USDC_MICRO`는 환경별 값이다(로컬·시험은 시험용 값, 라이브 기본 0).
- 총 발행 상한은 **가능한 최대치**로 둔다(U25 확정, 2026-11-05). `ledger.supply_cap(asset, issued, cap)`의 `cap`은 `numeric(40,0)`이고 값은 signed 64-bit 최대인 9223372036854775807이다(마이크로 단위. 잔액 컬럼이 BIGINT인 동안은 합이 이 값을 넘을 수 없다). **원자 UPDATE 구조(`UPDATE … SET issued = issued + :amt WHERE issued + :amt <= cap`, T8)는 구조 방어로 남긴다.** 교환으로 발행하는 POINT도 같은 행에 세지만 사실상 무제한이다. 남용은 사용자당 1회 지급(`github_id` 유일)과 속도 제한으로 막는다. 재충전은 **하지 않는다.** 추가 지급은 관리자 CLI로만 한다(사용자 결정 U24).

### 교환 (E2)
- `ExchangeUsdcToPoint(K)`(ledger usecase, `POST /api/ledger/exchange`)는 클라이언트 `Idempotency-Key`가 필수다(저널 키 `exchange:{userId}:{key}:{asset}`). 요청에는 상한 `maxUsdcMicro`와, 주문과 무관한 `exchange_quote`(userId, snapshotId, 만료)를 싣는다.
- 서버는 `x = exchangeCost(K)`가 `maxUsdcMicro`를 넘으면 `price_moved`로, 견적이 만료되었으면 `quote_expired`로 거절한다. 통과하면 한 트랜잭션에서 USDC 분개(사용자 → `rev:point_exchange:USDC`)와 POINT 분개(`exp:points_exchanged:POINT` → 사용자)를 기장한다. 성공하면 `ledger.points_exchanged`를 outbox로 발행한다.
- 반대 방향 API와 usecase는 **만들지 않는다.**
- 최소 단위는 1 POINT이고 교환 금액 한도는 없다(U26 확정: 무제한, 일일·건당 상한 삭제). 잔액 부족 검사, 견적 만료, `maxUsdcMicro` 보호는 그대로 둔다. 속도 제한 등급 `write.exchange`(P2 §16.2 표에 정의)도 적용한다. 이 등급은 남용 방어용이지 한도가 아니다.

### 혼합 결제 (E3) 요약 (상세는 P2 §6.1.1)
1. 결제 시작(`InitiatePayment`): 최신 accepted 스냅샷을 `payment.snapshot_id`로 고정한다. 포인트 잔액 `b`로 `P = usePoints ? min(b, T) : 0`, `R = T − P`, `u = buyerUsdcMicro(R)`를 계산해 `payment_leg` 계획 행을 만든다. 응답에 `{P, u, rate, snapshotId}`를 담고, 구매자가 금액을 확인한 뒤 확정한다.
2. 구매 확정(`ConfirmPurchase`, B12 쌍 #3): 같은 트랜잭션에서 POINT 분개(사용자 → `liab:escrow:POINT`)와 USDC 분개(사용자 → `liab:escrow:USDC`)를 자산별 1건씩, 키 접미 `:{asset}`을 붙여 `PostJournalsInTx` **한 번으로** 기장한다. 두 저널의 계정을 한꺼번에 잠근다(P0 R10). **같은 tx에서 `escrow` 행도 만든다**(최소 escrow, 쌍 #5는 Phase 3부터 활성). 락 순서는 ADR-040 결정 5의 전역 순서를 따른다. 어느 쪽이든 `account_balance` 조건부 갱신이 실패하면 **전체를 롤백**한다(예약은 유지, `insufficient_funds`).
3. 에스크로가 `held`일 때는 다리 행(`escrow_leg`)이 있다.

라이브에서 `USDC_LEG_ENABLED`가 off이면 `R > 0`인 계획(포인트 잔액이 주문 합계보다 적은 경우)은 `409 usdc_unavailable`로 막는다(화면 표기는 'USDC 입금 후 구매 가능', P2 §6.1.1).

### 환불 (E4) 요약 (상세는 P2 §6.6.1)
다리별 KRW 가치를 누적해서 추적한다. 다리별 환불 행은 자산별 멱등 키 `refund:{paymentId}:{eventId}:{asset}`을 쓴다. `R=0`인 포인트 단독 결제를 환불할 때는 USDC 다리를 건너뛴다. 부분 환불 역분개의 합은 원래 분개를 넘을 수 없다.

환불 `F`(KRW)는 `pk = min(P_rem, ⌊F·P_rem / T_rem⌋)`를 POINT 다리에, `F − pk`를 USDC 다리의 KRW 몫에 배정한다. USDC 다리 잔여를 넘으면 초과분은 POINT 다리로 넘긴다. USDC 환불 수량은 **누적 기준** `⌊R_done · u / R⌋`의 증분이다. 이렇게 하면 전액 환불은 낸 수량을 정확히 돌려주고, 부분 환불을 어떤 순서로 해도 다리별 환불 합이 낸 금액을 넘지 않는다.

### 선택적 Solana 지갑 (E6)
- 연결 흐름: `POST /api/me/wallet/challenge`(nonce·도메인·만료 5분, 사용자 바인딩) → 지갑이 메시지에 서명 → `POST /api/me/wallet/link {challengeId, publicKey, signature}`. 서버는 Ed25519 서명을 검증한다. 로컬에서 Bun의 `node:crypto`와 WebCrypto Ed25519 둘 다 검증 통과와 변조 거부를 확인했다. 공개키는 32바이트(base58 표기)이고, **공개키 하나는 한 사용자에게만** 연결할 수 있으며 해제할 수 있다. 테이블 구조와 챌린지 소진 규칙은 P0 §7.3에 있다.
- 지갑이 없어도 구매와 교환을 할 수 있다(라이브의 USDC 다리는 D1에 따라 6d 브리지 전까지 닫혀 있다). 지갑은 **Phase 6d의 소액 devnet 에스크로 시연**에만 필요하다.
- **온체인 시연 토큰(U28, 2026-11-05 확정)**: **자체 발행 `tUSDC`(devnet 모의 토큰)가 기본**이고, 설정 `SETTLEMENT_MINT`로 Circle devnet USDC(`4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`)에 연결할 수 있다.

| 방안 | 장점 | 단점 |
|---|---|---|
| A. Circle devnet USDC (`SETTLEMENT_MINT`로 선택) | 진짜 devnet USDC 민트다(Circle 문서 developers.circle.com/stablecoins/usdc-contract-addresses). Circle faucet과 Coinbase CDP faucet이 같은 민트로 보낸다(2026-11-05 검색) | 파우셋 한도가 있다(재확인 필요). 제3자 자료로는 Circle 20 USDC/2시간/주소(Circle 자체 페이지는 미확인), Coinbase 문서로는 Coinbase CDP 1 USDC/요청·10 USDC/24시간이다. 이전에 확인한 기록은 공개 파우셋 **요청당 10 USDC, 토큰·테스트넷당 24시간 1회**, 개발자 콘솔 파우셋 **요청당 20 USDC, 계정당 24시간 10회**다([Circle 공식 문서](https://developers.circle.com/wallets/developer-console-faucet), 구현할 때 재확인). 방문자가 외부 faucet을 직접 거쳐야 해서 시연 마찰이 크다 |
| B. 자체 발행 모의 토큰 `tUSDC` (**기본**) | 한도가 없다. 사이트가 연결된 지갑에 발행해 주고 수수료를 대납해서 마찰이 가장 적다 | **진짜 USDC가 아니다.** 화면과 메타데이터에 분명히 적어야 한다 |

  **결정(2026-11-05 사용자 확정)**: 기본은 B(`tUSDC`)이고, `SETTLEMENT_MINT`를 Circle devnet USDC 민트로 바꾸면 A로 연결된다. A는 폴백이 아니라 설정으로 고르는 대체 경로다. 지갑 연결은 유도하는 경로인데(U24), 외부 faucet(Circle, Coinbase CDP) 두 곳을 거치게 하면 방문자가 떠난다. 그래서 사이트가 tUSDC를 발행해 주고 devnet SOL 수수료도 사이트가 대납(fee payer)한다. 요구 사항은 다음과 같다.
  - 토큰 메타데이터 이름은 **'Test USDC (demo)'**로 하고, 화면에도 항상 `tUSDC`로 적어 진짜 USDC로 오해하지 않게 한다.
  - **민트 권한 키와 수수료 대납 키는 비밀이다.** devnet 전용이고 메인넷 키는 쓰지 않는다. [ADR-026](ADR-026-data-protection.md) 비밀 관리 대상으로 등재하고 `_FILE` 시크릿 파일과 로그 마스킹을 적용한다.
  - **지갑당 발행 속도와 횟수를 제한**한다. 수수료 대납 키의 잔액이 바닥나는 것과 발행 남용을 막기 위해서다.
  - **수수료 대납 안전장치(U29, 2026-11-05 확정)**: ① 지갑당 대납 횟수와 일일 총량에 상한을 둔다. ② 대납 키의 SOL 잔액이 기준 아래로 내려가면 Discord로 경보를 보낸다([ADR-027](ADR-027-server-logs.md) 경로, 게이지 `pf_wallet_fee_payer_balance_lamports` 제안). ③ 잔액이 바닥나면 대납을 멈추고 '사용자 faucet 안내' 화면으로 자동 폴백한다(지갑 연결과 원장 기능은 정상 동작). 사용자 1명당 약 0.003 SOL은 검증하지 않은 추정이다(서명당 약 5,000 lamports, 토큰 계정 임대료 약 0.002 SOL. 6d 착수 전에 다시 확인). 상한 숫자는 처음 값을 제안해 두고 6d 착수 때 확정한다. devnet SOL faucet의 한도는 확인하지 못했다.
  - `SETTLEMENT_MINT`가 Circle USDC이면 **사이트가 발행하지 않는다**(민트 권한이 Circle에 있다). 사용자가 Circle faucet으로 받은 토큰을 쓰고, 수수료 대납은 유지할 수 있다.

### 시드 상품 (U27)
- 실제 쇼핑몰(네이버 쇼핑 등)에서 대표 상품을 조사해 **참고 가격을 표시**한다. `catalog.product`에 `reference_price_krw`, `reference_source`(출처 이름), `reference_checked_on`(확인일)을 둔다. 스크래핑 같은 자동 수집은 하지 않는다. Phase 3 착수 때 사람이 조사해 `seeds/products.*`에 기록한다. 실제 가격 수치는 아직 확보하지 못해서 문서에 적지 않는다.
- 이미지는 쇼핑몰 것을 복사하지 않는다(저작권·약관). 자체 일러스트를 쓰거나 이미지 없이 둔다. 가격은 특정 시점의 스냅샷이고 실제 거래가가 아니라는 것을 화면에 표기한다.
- **지갑 없는 사용자는 USDC를 받지 않으므로(U24 해결) POINT 단독 구매가 핵심 경험이다.** 그래서 시드 상품 가운데 POINT 100,000 안에서 살 수 있는 상품이 많아야 한다. 시드 상품은 조사한 참고가를 그대로 쓰고(대략 현실 금액), 참고가 대부분이 100,000원 이하가 되도록 조사한다. 100,000원을 넘는 상품은 USDC 교환과 혼합 결제를 시연하는 데 쓴다. 이 시연은 로컬·시험 환경에서 하고, 라이브에서는 6d 브리지 전까지 숨기거나 'USDC 입금 후 구매 가능'으로 표기한다(D1).
- **가격 충돌은 (c)로 풀었다(2026-11-05 사용자 결정).** 첫 로그인 POINT 지급을 1,000에서 **100,000**으로 올리고(1 POINT = 1 KRW, 100,000 POINT = 100,000 KRW), 시드 상품은 **참고가 그대로의 대략 현실 금액**을 쓴다. 버린 안은 (a) 참고가 스케일링과 (b) 소액 상품군 필수 포함이다(소액 상품을 넣는 것 자체는 자유). 총 발행 상한(U25)은 이미 최대치라 바꾸지 않는다.

### 검산 (로컬 스크립트, 임의 정밀도)
| 항목 | 결과 |
|---|---|
| 포인트만 결제 (`T=50,000`, `P=50,000`, 환율 1,387.654321, 수수료 250bps) | gross 36,032,028 = `exp:point_redemption` 차변 36,032,028 = net 35,131,227 + fee 900,800 + dust 1, 일치 (POINT 분개 50,000/50,000 일치) |
| 혼합 결제 (`T=1,000,000`, `P=300,000`, 환율 1,400, 수수료 100bps) | 구매자 USDC `u`=500,000,000(500 USDC), gross 714,285,714, `r`=214,285,714. 차변 `escrow 500,000,000 + point_redemption 214,285,714` = 대변 `net 707,142,857 + fee 7,142,857 + dust 0`, 일치 |
| 교환 (50,000 POINT, 환율 1,387.654321) | 교환 비용 36,032,029 micro-USDC, 직접 지불 36,032,028. 교환이 1 micro-USDC 더 비싸다 |
| 무작위 정산 20만 건 (T 1천~500만, P 0~T, 환율 800~2,500, 수수료 {0,100,250,333}) | 자산별 차변≠대변 **0건**, `dust ∉ {0,1}` **0건**, `r < 0` **0건** |
| 교환 vs 직접 20만 건 | 교환이 더 싼 경우 **0건** |
| 무작위 부분 환불 29만 9천 단계(주문 10만 건, 1~5단계 뒤 잔액 전액 환불) | 다리별 환불 합 > 낸 금액 **0건**, 전액 환불 때 낸 수량과 불일치 **0건** |
| 부분 환불 예 (혼합 예시 주문에서 100,000 KRW 환불) | POINT 30,000 + USDC 50,000,000 (USDC 다리 KRW 몫 70,000). 이어서 잔여 900,000을 환불하면 POINT 270,000 + USDC 450,000,000이고, 누적 USDC 환불 500,000,000 = 낸 수량 |

위 시험은 순수 정수 모델이다. DB 통합 시험(지연 제약 트리거, 동시 확정)은 구현 단계에서 한다. 스크립트는 저장소에 두지 않았다. 그래서 **검산 벡터(P2 §8.5.1 V1~V4)를 시험 픽스처로 커밋**하고 무작위 시험은 시드를 고정하기로 했다(2026-11-05 3차 검토 C11). 픽스처는 아직 없고 Phase 3에서 만든다. 정산 `net`·`fee`는 유리수 `x_eff`에서 한 번만 내린다(ADR-040 결정 4 정정).

## 대안과 기각 이유
- **혼합 결제 없이 한 수단만 고르게 하기**: 정합성을 증명하기는 가장 쉽지만 사용자가 혼합 결제를 골랐다. 그에 따른 위험은 아래 표에 정리했다.
- **POINT↔USDC 양방향 교환**: 환전 차익과 인플레이션을 막아야 하고 이중 기장 정책도 커진다. 포인트가 플랫폼 크레딧이라는 성격도 흐려진다.
- **지갑 필수**: 방문자 대부분은 지갑이 없어서 데모를 해 볼 수 없다. 선택으로 둔다.
- **고정 교환 비율**: 단순하지만 스냅샷 환율과 어긋나면 직접 결제보다 싼 경로가 생겨 차익을 낼 수 있다. 스냅샷 기준을 택했다.
- **구매자 USDC 다리 올림**: 플랫폼 손실은 없지만 구매자가 정확한 가치보다 더 낸다. 정산 총액(내림)과 방향을 맞춰 내림으로 통일했다.

## 결과
- 얻는 것: 바둑 없이도 타임딜 구매를 처음부터 끝까지 시연할 수 있다. USDC·POINT 두 화폐의 원장 정합성을 속성 기반 시험으로 보여 줄 수 있고, 지갑 연결의 서명 검증도 시연할 수 있다.
- 치르는 것: 혼합 결제 때문에 결제·환불·에스크로·정산의 상태와 시험이 늘어난다. 최소 `pricefeed`와 USDC 계정을 Phase 3으로 앞당겨야 한다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 실제 시장 가격(수만 원대)에 비해 지급 POINT가 모자랄 수 있다 | 지급을 100,000 POINT로 올리고 시드 상품은 참고가를 그대로 쓴다(U27 (c) 확정). 100,000 POINT 안에서 살 수 있는 시드 상품이 많아야 하고, 그보다 비싼 상품은 USDC 교환·혼합 결제 시연용이다. 지갑 연결 안내로 USDC 경로(6d)를 유도한다. 모든 화면에 "모의"를 표시한다 |
| 가입 농사(여러 GitHub 계정으로 반복 수령) | GitHub 계정당 1회, 속도 제한, 지급 지표(`pf_ledger_demo_grant_total`) 경보. 총 발행 상한은 최대치라 이 방어에 들지 않는다(U25). GitHub 계정은 무료로 만들 수 있어서 완전히 막지는 못한다 |
| 다리별 환불·정산에서 반올림 오차가 쌓임 | 누적 기준 환불 규칙, 속성 기반 시험, 대사 질의 |
| 환율 변동으로 포인트 몫의 정산 비용이 달라짐 | 결제 시작 시 스냅샷을 고정하고, 플랫폼 부담분은 `exp:point_redemption`으로 드러낸다 |
| 사용자가 온체인 시연을 실제 USDC로 오해 | 화면과 README에 devnet·모의라고 적는다. 기본 `tUSDC`는 메타데이터 이름을 'Test USDC (demo)'로 하고 화면에도 `tUSDC`로 표기한다 |

## 검증 방법
- 속성 기반 시험: 무작위 혼합 결제·부분 환불·해제 수만 건에서 자산별 시산표 차이가 0이어야 한다(P2 §19).
- 통합 시험: 지급·교환·결제 확정이 지연 제약 트리거와 조건부 잔액 갱신을 거치고, 동시 요청에서도 음수 잔액이 생기지 않아야 한다.
- 계약 시험: 재사용한 지갑 챌린지, 만료된 챌린지, 다른 사용자의 서명을 모두 거절해야 한다.

## 재검토 조건
첫 로그인 지급을 실제로 남용하는 일이 생길 때. 혼합 결제의 정합성 시험이 일정에 부담이 될 때(단일 수단으로 줄인다). 실제 devnet USDC 연동 요구가 생길 때.

## 관련 ADR
ADR-011, ADR-015, ADR-037, ADR-038, ADR-039, ADR-040, ADR-041

## 개정 이력
- 2026-11-04: 초안. 첫 로그인 지급은 모의 USDC 10,000 + POINT 1,000이었다.
- 2026-11-05: 사용자 일괄 확정(U1)으로 Accepted가 되었다.
- 2026-11-05 개정 1: 첫 로그인 원장 지급을 POINT 1,000만으로 줄이고, USDC는 원장 고정 지급 없이 환경별로 공급하게 바꿨다(U24).
- 2026-11-05 개정 2: 시드 상품 가격 충돌을 (c)로 풀면서 첫 로그인 POINT 지급을 100,000으로 올렸다(U27).
- 2026-11-05: U25(총 발행 상한을 최대치로), U26(교환 무제한), D1(Phase 3 라이브는 POINT 단독 결제)을 반영했다.
- 2026-11-05: 시연 토큰은 처음에 '권고는 A(Circle devnet USDC), 한도가 막을 때만 B 폴백'으로 적었다. 사용자 확정(U28)으로 기본과 폴백이 뒤집혀 기본이 `tUSDC`가 되었고, A는 `SETTLEMENT_MINT`로 고르는 대체 경로가 되었다. 수수료 대납 안전장치(U29)도 확정했다.
- 2026-11-05: 3차 검토 C11. 검산 벡터를 시험 픽스처로 커밋하기로 하고, 정산 `net`·`fee`를 `x_eff`에서 한 번 내리는 식으로 ADR-040 결정 4와 맞췄다.
- 2026-12-22: 구현 현황을 적었다. E1의 devnet 토큰을 U28·P0 D26에 맞춰 기본 `tUSDC`(`SETTLEMENT_MINT`로 Circle USDC)로 고쳤다. E7과 위험 표의 총 발행 상한을 U25에 맞췄고, 라이브에서 `R > 0` 계획은 `409 usdc_unavailable`로 막는다는 것(P2 §6.1.1)을 적었다.
