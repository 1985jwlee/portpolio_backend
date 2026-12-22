# ADR-044: 배송사 어댑터와 추적 모델
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 아직 구현하지 않았다. 6c(WMS)에서 `CarrierGateway` 포트와 `SimulatedCarrier`를 만든다. 웹훅을 받을 inbox 표도 S3 예정이라 아직 없다.
- 근거: Phase 6 WMS 항목(ADR-016), ADR-015(모의 면책)·020(inbox)·021·023(레이트 제한 수치)·026(PII) / [phases/03-fulfillment.md](../design/phases/03-fulfillment.md) §5.3·§12.5
- 구현 순서(P0 D24): 6c.

## 맥락
배송 추적은 외부 시스템(택배사)의 상태를 우리 도메인으로 끌어오는 문제다. 택배사마다 상태를 부르는 말이 다르고, 이벤트는 중복되거나 늦게 오거나 순서가 뒤바뀌어 온다. 웹훅과 폴링을 같이 쓰는 경우도 많다. 이 프로젝트는 모의 환경이라 실제 택배사에 붙지 않는다. 그래도 어댑터 경계는 실제와 똑같이 설계해서 중복·지연·역순을 어떻게 버티는지 보여 줘야 한다(ADR-015).

## 결정
1. **포트 `CarrierGateway`를 두고 구현은 어댑터로 나눈다.** 메서드는 `createShipment`, `cancelShipment`, `fetchTracking(trackingNo, since)`다. 6c 구현은 `SimulatedCarrier` 하나뿐이다. 실제 택배사 연동은 같은 포트에 새 어댑터를 붙이면 되지만, 택배사는 모의만 쓰기로 했으므로(U5, 2026-11-05) 하지 않는다.
2. **정규화한 추적 상태 어휘는 도메인이 소유한다.** `LABEL_CREATED`, `PICKED_UP`, `IN_TRANSIT`, `OUT_FOR_DELIVERY`, `DELIVERED`, `FAILED_ATTEMPT`, `EXCEPTION`, `RETURNING`, `RETURNED_TO_SENDER`, `LOST`다. 택배사별 원시 상태는 `TrackingNormalizer`(어댑터 쪽 매핑 표)가 바꾼다.
3. **웹훅은 inbox로 받고 폴링은 보조 경로로 둔다.** 웹훅은 서명과 타임스탬프를 검증하고 `(carrier, event_id)`를 유일 키로 둔다. 폴링은 웹훅이 유실될 때를 대비한 것이다. 두 경로는 같은 `carrier_event`와 같은 반영 usecase(`ApplyTrackingEvent`)로 합쳐진다.
4. **상태 반영 규칙**
   - 상태마다 순위(rank)가 있다. 현재보다 순위가 낮은 늦은 이벤트는 이력만 남기고 상태를 되돌리지 않는다.
   - 같은 순위의 재전송은 `ON CONFLICT`로 무시한다.
   - 예외로 `FAILED_ATTEMPT ↔ OUT_FOR_DELIVERY`, `EXCEPTION ↔ IN_TRANSIT`처럼 정해 둔 순환 전이만 허용한다. 순환 전이는 현재 반영된 이벤트보다 `attempt_no`(EXCEPTION은 `exception_seq`)나 `occurred_at`이 엄격히 큰 이벤트만 일으킬 수 있다. 같거나 작으면, 늦게 온 재전송도 포함해서 이력만 남긴다.
   - 예: OFD(attempt 1) → FAILED(attempt 1) 다음에 OFD(attempt 1)가 다시 와도 FAILED를 되돌리지 못한다.

   4-1. **반송 이후**: `RETURNED_TO_SENDER`는 끝이 아니라 `ReturnCase(origin = RTS)`를 만드는 계기다. 이어서 반송 입고(`RETURN_RECEIPT`), 검수, 재입고 또는 폐기를 거쳐 재고가 원장으로 돌아온다. 종료 상태에서는 추적 이벤트가 상태를 바꾸지 못하지만, ReturnCase는 별도 집합체로 계속 진행한다.
5. **외부 호출은 트랜잭션 밖에서 한다(ADR-021).** 택배 멱등 키는 `fo_id + seq`다.
6. **개인정보는 최소한만 다룬다.** 택배 이벤트에는 `raw_status`와 시각만 저장하고 수취인 정보는 가져오지 않는다. 택배사로 보내는 수취인 정보는 `createShipment`를 호출하는 순간에만 복호화해 넘기고, 로그에 남기지 않는다.

## 설계 상세

### 포트와 어댑터
```mermaid
classDiagram
    class CarrierGateway {
        <<interface>>
        +createShipment(req) CreateResult
        +cancelShipment(trackingNo) CancelResult
        +fetchTracking(trackingNo, since) RawTrackingEvent[]
        +verifyWebhook(headers, body) VerifiedEvent
    }
    class SimulatedCarrier
    class TrackingNormalizer {
        <<interface>>
        +normalize(raw) NormalizedTrackingEvent
    }
    class SimulatedNormalizer
    CarrierGateway <|.. SimulatedCarrier
    TrackingNormalizer <|.. SimulatedNormalizer
    SimulatedCarrier ..> SimulatedNormalizer
    class ApplyTrackingEvent {
        +execute(event) Result
    }
    ApplyTrackingEvent ..> TrackingNormalizer
```

### 상태 순위 (제안)
| 상태 | rank |
|---|---|
| LABEL_CREATED | 10 |
| PICKED_UP | 20 |
| IN_TRANSIT | 30 |
| OUT_FOR_DELIVERY | 40 |
| FAILED_ATTEMPT | 35 (OUT_FOR_DELIVERY와 순환 전이 허용) |
| EXCEPTION | 33 (복구 전이 허용) |
| RETURNING | 50 |
| DELIVERED / RETURNED_TO_SENDER / LOST | 90 (종료) |

종료 상태(`DELIVERED`, `RETURNED_TO_SENDER`, `LOST`)에서는 어떤 추적 이벤트도 상태를 바꾸지 못하고 이력만 남긴다. 순환 전이 쌍은 위 4번의 단조 조건을 지켜야 한다.

### 웹훅 보안
- `X-Signature`는 `timestamp + "." + body`로 계산한 HMAC-SHA256이다. `X-Timestamp` 허용 오차는 5분이다(제안). 재생은 `(carrier, event_id)` 유일 키로 막는다.
- 서명 키는 시크릿 파일 `CARRIER_WEBHOOK_SECRET`에 둔다. 회전 절차는 ADR-028 표에 추가한다.

### 시뮬레이터 신뢰도
`SimulatedCarrier`는 설정으로 지연 분포, 실패율, 중복, 역순, 유실, 서명 오류를 주입한다. 이것이 추적 시험의 입력이다. 시뮬레이터 시간 가속은 플랫폼에 하나뿐인 `DemoClock` 포트로 한다. 배율은 한곳에서 정하고, 에스크로·반품 기한과 같은 시계를 쓴다. 풀필먼트 전용 시계는 따로 두지 않는다.

## 대안과 기각 이유
- **실제 택배사 API 연동**: 계정, 비용, 요청 한도에 묶인다. 포트폴리오의 모의 원칙(ADR-015)과 무료 호스팅 제약에도 맞지 않는다.
- **택배사 상태를 그대로 저장**: 도메인이 택배사 어휘에 묶인다.
- **웹훅만 사용**: 유실되면 복구할 길이 없다. 폴링 보조가 필요하다.
- **최신 시각만 믿음**: 택배사 시계 오차나 같은 시각에 찍힌 이벤트가 있어서 순위 규칙이 더 안전하다.

## 결과
- 얻는 것: 택배 연동에서 실제로 어려운 부분(중복·역순·유실)을 시험할 수 있는 형태로 다룬다. 어댑터를 갈아 끼울 수 있다.
- 치르는 것: 정규화 표와 시뮬레이터를 계속 손봐야 하고, 웹훅 서명 키를 관리해야 한다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 순위 규칙이 실제 택배의 예외 흐름과 맞지 않음 | 순환 전이 표 명시, 순환은 `attempt_no`/`occurred_at` 단조 조건, 시뮬레이터에 예외 시나리오 추가 |
| 웹훅 유실 | 폴링 보조, `pf_wms_carrier_event_lag_seconds` 경보 |
| 서명 키 유출 | 회전 절차, 타임스탬프 윈도우 |
| 어댑터 외부 호출 중복 | 택배 멱등 키, 유일 키 (`fo_id`,`seq`) |

## 검증 방법
- 단위: `TrackingNormalizer` 매핑 표와 순위 규칙을 표 기반으로 시험한다.
- 통합: 중복·역순·유실을 주입해도 최종 상태가 기대와 같다(AC-WM-07).
- 보안: 서명이 틀리거나 타임스탬프가 오래된 요청을 거절한다.

## 실서비스라면
택배사별 어댑터와 SLA 모니터링, 운송장 재발급 자동화, 배송 조회 API의 요청 한도 관리, 택배사 점검 때 자동 우회를 둔다.

## 재검토 조건
실제 택배사 연동을 추가할 때. 상태 어휘가 모자라 정규화 표가 커질 때.

## 관련 ADR
ADR-015, ADR-020, ADR-021, ADR-026, ADR-028, ADR-043

## 개정 이력
- 2026-11-05: 사용자 일괄 확정(U1)으로 Accepted.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 결정 1의 "M1 구현"은 구현 순서(D24)상 6c에서 만드는 것이라 "6c 구현"으로 고쳤다. 2차 점검에서 같은 결정의 "M1+ 범위에서는 하지 않는다"를 근거인 P0 U5(택배사 모의만)로 바꿔 적었다.
