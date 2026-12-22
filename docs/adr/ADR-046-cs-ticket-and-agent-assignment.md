# ADR-046: CS 티켓과 상담원 배정(상태 머신, CAS 선점과 임대, 주문 연동)
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 아직 구현하지 않았다. 6a에서 `support` 모듈로 만든다. 지금 있는 것은 같은 방식의 관리자 허용목록(`ADMIN_GITHUB_IDS`, S2의 `RequireAdmin`)뿐이고 `AGENT_GITHUB_IDS`는 아직 없다.
- 근거: README 로드맵 Phase 6(CS 채팅) / ADR-016(확장은 독립 DoD) / ADR-021(상태 선점·임대·낙관적 버전) / ADR-028(역할·감사)
- 구현 순서(P0 D24): 6a.
- 관련 문서: [phases/04-chat](../design/phases/04-chat.md) §3.4·§15·§16

## 맥락
CS 채팅에는 일반 대화방과 달리 작업 단위(티켓)가 있다. 접수, 배정, 진행, 해결, 종료 순으로 흘러간다. 설계할 것은 이렇다.
- 여러 상담원이 같은 티켓을 동시에 집는 경합
- 응답 없는 상담원이 티켓을 계속 붙잡고 있는 문제
- 주문 정보 연동
- 첫 응답 시간 같은 응대 품질 지표

운영자는 지금 한 명이지만 구조는 N명을 가정한다.

## 결정
1. **모듈을 나눈다.** `chat`은 범용 방·메시지 엔진이고, `support`는 티켓 수명주기·배정·SLA를 맡는다. `support`가 `chat`의 공개 `…InTx` 함수(`OpenRoomInTx`, `PostMessageInTx`, `CloseRoomInTx`, `AddParticipantInTx`, `RemoveParticipantInTx`)를 호출한다. `chat`은 `support`를 모르고 `support.*` 이벤트도 구독하지 않는다.
2. **티켓 상태 머신**은 `open → assigned → in_progress → resolved → closed`다. `resolved → open`(재오픈)은 대기열로 돌아가며 새 `claim_token`과 새 `claimed_at`을 받는다. `resolved`·`closed`로 바뀔 때는 같은 tx에서 상담원을 `RemoveParticipantInTx`로 빼고 `claim_token`을 교체한다. 모든 전이는 조건부 UPDATE(`WHERE status = $기대 AND version = $v`)로 한다.
3. **배정은 당기기(pull) 방식이 기본이다.** 상담원이 대기열에서 티켓을 선점(claim)한다(CAS). 자동 배정(최소 부하)은 같은 CAS를 부르는 선택 잡으로 둔다.
4. **선점에는 임대가 붙는다.**
   - 상담원의 REST 활동(메시지 전송, `POST /agent/tickets/{id}/heartbeat`)마다 `lease_until`이 늘어난다.
   - `typing`은 연장 신호가 아니다. WS 인바운드는 DB에 쓰지 않고, gateway에는 쓰기 경로가 없다.
   - 연장에는 총 상한이 있다. `lease_until ≤ claimed_at + 2시간`(제안)이다. 상한을 넘으면 임대가 끝나 티켓이 대기열로 돌아가고, 상담원은 다시 `ClaimTicket`해야 한다. 응답 없는 상담원이 티켓을 무한정 붙잡지 못하게 하려는 것이다.
   - 임대가 끝난 `assigned`·`in_progress` 티켓은 모두 reaper 잡이 `open`으로 되돌린다. 이때 `claim_token`을 바꿔서 이전 상담원이 늦게 보낸 응답이 상태를 덮어쓰지 못하게 한다(ADR-021 펜싱).
   - 상담원 임대 연장은 M1 ADR-021(토큰 조건 연장 허용)을 근거로 하고, 연장 간격은 임대 길이의 1/3 이하로 둔다.
5. **역할**: 일반 사용자 `customer`, 상담원 `agent`, 관리자 `admin`이다. P0 D11에 따라 `agent`, `operator`, `admin`은 모두 설정 허용목록이고 DB 권한 플래그는 없다. 상담원 목록은 M1 관리자와 같은 방식의 설정 허용목록(`AGENT_GITHUB_IDS`)으로 시작하고, Passkey를 들일 때 다시 본다. 티켓은 로그인한 사용자만 열 수 있다. 주문과 연결하려면 신원이 있어야 하기 때문이다.
6. **티켓 전이와 메시지·방·참가자 변경은 한 트랜잭션이다.**
   - 조율자 `support`(L5)가 `chat.PostMessageInTx`, `OpenRoomInTx`, `CloseRoomInTx`, `AddParticipantInTx`, `RemoveParticipantInTx`(L3)를 직접 부른다. B12 허용 쌍 #1이다([ADR-030](ADR-030-service-boundary-criteria.md) / [phases/00 §2.4](../design/phases/00-platform-evolution.md)).
   - 쌍 #1의 조율자는 `OpenTicket`, `ClaimTicket`, `ReleaseTicket`, `ReplyTicket`, `ResolveTicket`, `CloseTicket`, `TicketAutoCloser`, `TicketLeaseReaper`다(P0 §2.4 쌍 #1에 반영돼 있다).
   - `ClaimTicket`은 상담원을 참가자로 넣고, `ReleaseTicket`과 reaper는 이전 상담원을 뺀다. 빼지 않으면 이전 상담원이 REST 조회로 복호화된 대화를 계속 읽을 수 있다.
   - 방 접근 판정 포트 `RoomAccessPolicy`는 `realtime` 소유다. `support`가 `CsRoomPolicy`를 구현해 등록하고, 판정은 쓰기 모델 `ticket.agent_user_id`를 기준으로 한다.
   - `chat`은 `support`를 임포트하지 않고, 중첩 `uow.run`도 없다.
7. **주문 연동**: 티켓에는 `order_id`(선택)가 있다. 상담원 화면의 주문 요약은 읽기 포트(`commerce`의 공개 usecase)로 가져온다. 고객이 자기 주문만 연결할 수 있도록 서버가 소유자를 검증한다.
8. **재오픈 창**: 해결 후 7일(제안) 안에는 고객이 다시 열 수 있고, 그 뒤에는 `close` 잡이 `closed`로 바꾼다. 종료된 티켓의 방은 읽기 전용이 된다.
9. **SLA 지표**: 첫 응답 시간, 해결 시간, 대기열 길이를 지표로 내보낸다. 식별자는 레이블에 넣지 않는다.
10. **열람 감사**: 상담원이나 관리자가 CS 대화를 열면 `admin.support_conversation_opened`(감사 `actor_role=agent|admin`)를 남긴다. 조회할 때마다가 아니라 열람 세션당 1회다(ADR-047).

## 설계 상세

### 상태 머신
```mermaid
stateDiagram-v2
    [*] --> open : 고객 접수(OpenTicket)
    open --> assigned : 상담원 선점(CAS, 임대 시작)
    assigned --> open : 임대 만료 회수(reaper) 또는 상담원 반납
    assigned --> in_progress : 상담원 첫 응답
    in_progress --> in_progress : 메시지 교환(임대 연장)
    in_progress --> open : ReleaseTicket 또는 임대 만료(무응답) 회수
    in_progress --> resolved : 상담원 해결 처리
    resolved --> open : 고객 재오픈(7일 이내, 새 토큰·새 배정 시각)
    resolved --> closed : 7일 경과(close 잡) 또는 고객 종료
    open --> closed : 고객 취소(접수 직후)
    closed --> [*]
```

### 선점 경합
```mermaid
sequenceDiagram
    participant A1 as 상담원 A
    participant A2 as 상담원 B
    participant API as api (ClaimTicket)
    participant DB as support.ticket
    A1->>API: POST /agent/tickets/{id}/claim
    A2->>API: POST /agent/tickets/{id}/claim
    API->>DB: UPDATE … SET status='assigned', agent=A, claim_token=T1, lease_until=now()+10m, version+1 WHERE id AND status='open' AND version=$v
    DB-->>API: 1행 (A 성공)
    API->>DB: UPDATE … WHERE status='open' (B)
    DB-->>API: 0행
    API-->>A2: 409 conflict (이미 배정됨) + 현재 상태
```

### 임대 회수와 펜싱
- `lease_until`은 기본 10분이고(제안), 상담원이 메시지를 보내거나 하트비트(REST)를 보낼 때마다 10분씩 늘어난다. 단 `claimed_at + 2시간`을 넘지 못한다(제안). `typing`으로는 늘어나지 않는다.
- reaper는 임대가 끝난 `assigned`/`in_progress` 티켓을 `open`으로 되돌린다(`ReleaseTicket`도 같은 두 상태에서 동작한다). 이때 `claim_token`을 새로 만들고, 이전 상담원을 참가자에서 빼고(`RemoveParticipantInTx`), 시스템 메시지를 남긴다. 이전 상담원이 늦게 보낸 `resolve`는 토큰이 맞지 않아 `409`가 된다.
- 같은 상담원이 다시 선점하는 경우를 위한 별도 규칙은 없다. `open`으로 돌아온 티켓을 일반 `ClaimTicket`으로 다시 집을 뿐이다. 임대는 새로 시작하고 `claimed_at`도 갱신된다.

## 대안과 기각 이유
- **채팅과 티켓을 한 모듈에 둠**: 범용 엔진(대국 채팅)이 CS 도메인을 알게 된다. 나눠 두면 CS를 Phase 6의 독립 DoD로 멈췄다 다시 시작할 수 있다.
- **자동 배정만 둠**: 상담원이 한 명이라 의미가 적고, 스킬이나 근무 시간 같은 부하 분산 규칙 때문에 범위가 커진다. pull과 선택형 자동 배정으로 시작한다.
- **임대 없는 배정**: 응답 없는 상담원이 티켓을 무한정 붙잡는다.
- **외부 헬프데스크 연동**: 무료·무카드 원칙에도, 백엔드 역량을 보여 준다는 목적에도 맞지 않는다.

## 결과
- 얻는 것: 경합에 안전한 배정, 응답 없는 상담원의 티켓 회수, 범용 채팅과 CS의 경계 분리, 응대 지표.
- 치르는 것: `support` 모듈과 reaper·close 잡이 늘고, 상담원 허용목록을 관리해야 하며, 주문 연동용 읽기 포트에 의존한다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 임대 회수와 상담원 응답이 경합 | `claim_token` 펜싱, 응답 usecase가 토큰과 상태 조건을 확인 |
| 고객이 남의 주문을 연결 | 서버가 `order.owner == customer`를 검증하고, 다르면 `403` |
| 상담원 계정 탈취 | 허용목록 회수와 세션 폐기(ADR-028), 상담 대화 열람 감사(열람 세션당 1회) |
| 배정이 풀린 상담원이 대화를 계속 읽음 | `RemoveParticipantInTx`, 그리고 `CsRoomPolicy`가 쓰기 모델 `ticket.agent_user_id`로 판정(읽기 모델 지연과 무관) |
| 티켓 스팸 | 고객당 열린 티켓 상한(제안 3), 접수 속도 제한 |

## 검증 방법
- 동시성: 두 상담원이 동시에 claim하면 한 명만 성공한다. 임대가 끝난 뒤 이전 상담원의 resolve는 거절된다.
- 상태 머신: 허용되지 않은 전이는 `409`다. 재오픈 창 경계(7일)를 확인한다. 해결 뒤 이전 상담원의 REST 열람은 `403`이고, 재오픈한 티켓의 `claimed_at + 2시간` 상한은 새 배정 시각부터 다시 센다.
- 통합: 접수부터 배정, 대화, 해결, 종료까지 end-to-end로 돌리고 재접속 복구를 확인한다.

## 실서비스라면
상담원 근무 일정, 스킬 라우팅, SLA 경보, CSAT 설문, 전용 CS 도구, 감사 로그 장기 보관을 둔다.

## 재검토 조건
상담원이 둘 이상이 될 때(자동 배정 규칙 확정). 임대 10분이 실제 응대 패턴과 맞지 않을 때. Passkey나 RBAC를 들일 때(P0 D11·D12).

## 관련 ADR
ADR-016, ADR-021, ADR-027, ADR-028, ADR-045, ADR-047, ADR-052(support→chat `InTx` 쌍의 추출 가능성 표기)

## 개정 이력
- 2026-11-05: 사용자 일괄 확정(U1)으로 Accepted.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 확정된 결정인데 남아 있던 "잠정" 표기를 지웠다. 재검토 조건의 "ADR-030 P0 제안"은 ADR-030에 Passkey·RBAC 내용이 없어 근거를 P0 D11(역할)·D12(Passkey)로 바로잡았다. support→chat `InTx` 쌍을 추출 한계로 적은 ADR-052를 관련 ADR에 더했다. 2차 점검에서 결정 6의 "P0 표 갱신 요청"을 "P0 §2.4 쌍 #1에 반영돼 있다"로 고쳤다. P0 허용 쌍 표의 #1 조율자 칸에 여덟 usecase가 모두 들어가 있다.
