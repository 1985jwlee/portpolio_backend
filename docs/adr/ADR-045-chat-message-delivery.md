# ADR-045: 채팅 메시지 전달 모델(REST 쓰기, 방별 순번, 멱등, 재개)
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 아직 구현하지 않았다. `chat` 코어는 6a에서 만들고 대국 채팅은 Phase 1에서 붙인다. 이 결정이 재사용하는 가드 체인과 `Idempotency-Key` 멱등 저장소(`identity.request_key`, 24시간 재생)는 S2에서 만들었고, outbox·디스패처(S3)와 ws-gateway(S4)는 아직 없다.
- 근거: README 로드맵 Phase 1(대국 채팅)·Phase 6(CS 채팅) / ADR-014(재접속)·018(CQRS)·020(inbox)·021(동시성)·025(쓰기는 트랜잭션) / design/04(WS 프로토콜)·F14(realtime)
- 구현 순서(P0 D24): `chat` 코어는 6a(CS 채팅)에서 먼저 들어오고, 대국 채팅 룸 종류는 Phase 1에서 추가한다(P0 §1.4 G9).
- 관련 문서: [phases/04-chat](../design/phases/04-chat.md) §4·§5·§13

## 맥락
M1의 WebSocket은 읽기 전용 푸시 채널이고 쓰기는 REST다(ADR-018). 채팅은 사용자 입력이 잦고, 순서와 중복 방지와 재접속 복구가 가장 중요하다. 정해야 할 것은 네 가지다.
1. 메시지를 어디로 보내는가(REST인가 WS 인바운드인가)
2. 순서의 기준, 곧 방별 순번을 누가 언제 매기는가
3. 중복 전송을 어떻게 막는가
4. 놓친 메시지를 어떤 경로로 복구하는가

M1은 `change_log` 채널 순번을 소비자(broadcaster) 쪽에서 매긴다(F14 D1). 이 방식이 채팅에도 맞는지 따져 봐야 한다.

## 결정
1. **쓰기는 REST로 한다**(`POST /api/rooms/{roomId}/messages`). 가드 체인(Origin·Session·RateLimit·Schema), `Idempotency-Key`, 감사, 오류 매핑은 M1 것을 그대로 쓴다. WS는 푸시를 맡고, 인바운드로는 구독 제어(join/leave)와 휘발성 입력(typing)만 받는다.
2. **방별 순번은 명령 쪽에서 매긴다.** 같은 트랜잭션에서 `chat.room.last_seq`를 `UPDATE … SET last_seq = last_seq + 1 … RETURNING`으로 올리고 그 값을 메시지 `seq`로 쓴다. 방 행 잠금으로 방 안의 쓰기가 직렬화되므로 seq 순서가 곧 커밋 순서이고, 롤백하면 구멍이 생기지 않는다. 정책 검사(`ContentPolicy`)는 잠금을 잡기 전에 한다.
3. **중복 전송은 클라이언트 메시지 id로 막는다.**
   - 헤더 `Idempotency-Key`를 `client_msg_id`로 쓰고, `UNIQUE (room_id, sender_key, client_msg_id)`를 최종 심판으로 둔다(ADR-021 6번).
   - 같은 id로 다시 보내면 기존 메시지(같은 seq)를 돌려준다.
   - `request_key`(24시간)가 남아 있으면 저장된 응답을 재생한다.
   - `request_key`가 만료된 뒤 유일 키 충돌이 나면 카운터가 이미 올랐을 수 있다. 그래서 트랜잭션을 롤백해 카운터를 되돌린 다음 기존 메시지를 조회해 응답한다. 어느 경로로 가도 방 seq는 연속이다. 롤백 없이 기존 행만 돌려주면 카운터만 오른 채 커밋되어 gap이 영영 남는다는 지적이 검토에서 나와 이렇게 정했다.
4. **전파는 M1 파이프라인을 따른다.** 메시지 저장과 outbox(`chat.message_posted`)를 한 트랜잭션으로 묶고, 디스패처가 소비자 둘에게 넘긴다. `chat-projector`는 `chat_read.message_view`를 갱신하고 `chat-broadcaster`는 `/ws/room` 구독자에게 푸시한다. 푸시 메시지에는 방 순번 `seq`를 그대로 싣는다. 소비자가 순번을 새로 매기지 않는다.
5. **재개는 읽기 모델로 한다.**
   - 클라이언트가 방별 마지막 `seq`를 `room.join { room, resume }`에 실어 보내면, gateway가 `RoomEventSource`(chat 구현)로 `chat_read.message_view`에서 `seq > resume`를 재생한다. 이력이 없거나 간격이 너무 크면 최근 N건 스냅샷으로 대신한다.
   - 순서는 구독 등록이 먼저다. 그다음 `head`를 쓰기 모델 `room.last_seq`에서 읽는다. 읽기 모델이 `head`에 못 미치면 gateway가 100ms 간격으로 최대 2초까지 기다리며 다시 본다.
   - 그래도 모자라면 뒤처진 재생이나 스냅샷을 내보내지 않고 `room.error{unavailable, fatal}`과 `4500`으로 거절한다. gap으로 넘기면 `head`를 믿은 클라이언트가 그 구간을 영영 놓친다는 지적이 3차 검토에서 나왔다. 방명록 RT-05와 같은 방식이고, replay·snapshot·대국 룸 모두 같은 계약을 따른다.
   - 스냅샷을 보낸 뒤에는 구독 버퍼에서 `seq > head`인 것만 내보낸다. 룸 `hb`(대국은 `clock`도)가 현재 `head`를 실어 보내므로 한동안 메시지가 없어도 누락을 알아챌 수 있다.
   - 재생은 송신 큐를 거치지 않고 드레인 기반으로 보낸다. 큐 상한(`4408`) 때문에 재접속이 반복되는 것을 막기 위해서다. 클라이언트는 지수 백오프와 지터를 쓰고, `4408`이 연달아 오면 스냅샷 모드로 바꾼다. 두 소비자의 처리 속도가 달라 push가 투영보다 먼저 도착할 수 있다는 검토 의견을 반영했다.
6. **암호화 방(CS)은 응답 재생과 재개에서도 본문을 내보내지 않는다.** `request_key.response_body`에는 `{messageId, seq}`만 저장한다. 재개·스냅샷 모드에서는 `room.joined{head}`와 `chat.notice {room, seq}`만 보낸다. 본문은 REST로 조회하고 api가 복호화한다(ADR-047). 지원 방에 보내는 경로는 `/support/tickets/{id}/messages` 하나이고, `POST /rooms/{id}/messages`로 `support_ticket` 방에 보내면 `409 room_kind_mismatch`로 거절한다.
7. **WS 룸 인바운드는 `room.join`, `room.leave`, `typing` 3종뿐이다**(P0 §6.3 허용 목록). 연결 공통인 `hello`, `ping`을 더하면 5개다. `room.join`과 `room.leave`를 합쳐 연결당 초당 5회까지이고 넘으면 `4429`다(P0 §6.8). 어느 인바운드도 DB에 쓰거나 임대를 연장하지 않는다.
8. **금칙어는 거절하지 않고 마스킹한다**(U17, 2026-11-05).
   - 대국 채팅의 `ContentPolicy`는 길이·링크·중복 위반만 `400 validation_failed`로 거절한다. 금칙어는 서버가 `*`로 바꿔서(코드포인트당 1개, 길이 그대로) 저장하고 push한다.
   - 바꾸기 전 원문은 저장하지 않는다(제안). 저장소, outbox, push, 읽기 모델, `request_key` 응답 모두 치환본만 다루고, 응답에는 `masked` 플래그를 싣는다.
   - 띄어쓰기나 자모 분리 같은 우회는 신고로 보완한다. CS 방에는 이 규칙을 적용하지 않는다.
   - 초기 금칙어 목록은 빈 목록으로 시작하고 운영하면서 채운다(2026-11-14 결정, phases/04-chat §23). 목록이 비어 있으면 모든 메시지가 그대로 통과한다.

## 설계 상세

### 순번을 매기는 위치 비교
| 안 | 방식 | 장점 | 단점 | 판정 |
|---|---|---|---|---|
| A. M1 방식(소비자 쪽 채널 카운터) | broadcaster가 `change_log` 트랜잭션에서 매긴다 | M1 코드를 재사용한다 | 순번이 작성 순서가 아니라 전달 순서다(소비자 동시성에 좌우됨). 이력 보관 1시간(ADR-023) 한계 | 기각 |
| **B. 명령 쪽 방 카운터(채택)** | PostMessage 트랜잭션에서 매긴다 | 작성 순서가 정본이고, 영속 이력이 그대로 재개 원본이 되며, 클라이언트가 gap을 정확히 알아챈다 | 방 단위로 쓰기가 직렬화된다(핫 방 경합) | **채택**. 방당 쓰기율이 낮아 문제없다(§20 추정) |
| C. uuid v7 시간순만 | 순번 없이 id로 정렬 | 락이 없다 | gap을 감지할 수 없고 재개 기준이 모호하다 | 기각 |

### 쓰기 경로(요약)
```mermaid
sequenceDiagram
    participant C as 브라우저
    participant A as api (PostMessage)
    participant DB as 쓰기 모델
    participant W as worker
    participant G as ws-gateway
    C->>A: POST /rooms/{id}/messages (Idempotency-Key = clientMsgId)
    A->>DB: tx: 방 잠금+seq 증가, 멤버십·뮤트·상태 검사, message INSERT, outbox
    A-->>C: 201 {message, seq}
    W->>DB: outbox → chat-projector (message_view) · chat-broadcaster
    W-->>G: NOTIFY chat_room_changed
    G-->>C: chat.message {room, seq, …}
```

### WS 인바운드 예외
M1의 "WS는 읽기 전용" 원칙을 세 가지 휘발성·제어 메시지에 한해 풀어 준다. 구독 제어인 `room.join`/`room.leave`와 상태 표시용 `typing`이다. 셋 다 DB에 쓰지 않고, 감사 대상도 아니며, 티켓 임대도 연장하지 않는다. 속도는 M1의 클라이언트 메시지 한도(초당 10건, `4429`)와 룸 구독 한도(`room.join`·`room.leave` 합산 초당 5회, P0 §6.8)를 따른다.

### REST 대신 WS로 보내는 안을 다시 꺼낼 조건
REST 쓰기 지연(요청부터 응답까지)이 p95 150ms(제안)를 넘는 것이 측정되면 `chat.send` 인바운드를 들인다. 그때도 같은 usecase와 `client_msg_id` 규약을 쓰고, 전송 수단만 바뀐다.

## 대안과 기각 이유
- **WS 인바운드 전송을 기본으로**: 지연은 줄지만 가드 체인, 멱등, CSRF 방어를 WS용으로 다시 만들어야 하고 M1의 "WS 읽기 전용" 원칙도 깨진다. 측정 전이라 기각했다(위의 조건 참고).
- **읽기 모델 없이 `chat.message`를 직접 조회**: 조회는 읽기 모델로만 한다는 CQRS 규칙을 깬다. 이력 조회는 `chat_read`로 한다.
- **방 단위 락 없이 uuid로 정렬**: gap을 감지할 수 없어 재접속 복구 규약이 약해진다.

## 결과
- 얻는 것: 작성 순서가 정본인 방별 순번, 중복 전송에 안전한 쓰기, DB 이력으로 보장되는 재접속 복구, M1 인프라(가드·outbox·inbox·감사) 재사용.
- 치르는 것: 방 단위 쓰기 직렬화. 전송이 REST 왕복과 비동기 푸시(수십~수백 ms)라 WS로 바로 보내는 것보다 즉시성이 떨어진다. `/ws/room`에 인바운드 예외 3종이 생긴다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 푸시가 읽기 모델 투영보다 먼저 도착해 재개가 비어 보임 | plain 방은 push에 본문이 들어 있어 다시 조회할 필요가 없다. 재개는 구독 먼저, 그다음 `head`(쓰기 모델), 그다음 읽기 모델 대기·재시도 순서로 해서 구독 직전의 push 유실을 막는다. 그래도 모자라면 클라이언트가 gap으로 알아채고 REST로 채운다. CS 방은 알림만 오므로 GET이 비면 짧게 백오프하며 다시 시도한다 |
| 핫 방의 방 행 경합 | 방당 쓰기율 상한(속도 제한), 관전자 쓰기는 별도 등급, 대국 방은 최대 인원 제한 |
| 전달이 늦어 채팅이 답답함 | 지표 `pf_chat_fanout_seconds`로 감시하고, 조건을 넘으면 WS 전송 도입 |
| 같은 `client_msg_id`를 다른 본문에 재사용 | `request_hash`(서버 비밀 키 HMAC, CS 방은 `roomId·clientMsgId·길이`만)가 다르면 `422 idempotency_key_reuse`(M1 규칙). CS 방에서 길이까지 같은 다른 본문은 유일 키 충돌로 기존 행을 돌려준다 |
| `request_key`가 만료된 뒤의 재전송이 카운터만 올림 | 충돌하면 롤백한 뒤 기존 행 반환(결정 3), 시험 CH-AC9 |
| 원문을 남기지 않아 신고 처리자가 치환 전 내용을 볼 수 없고 오탐을 되돌릴 수 없음. 우회 표현은 치환되지 않음 | `masked` 플래그와 마스킹 지표로 상습 여부를 짐작하고, 신고 시 앞뒤 5건 스냅샷(치환본)을 남긴다. 한계가 드러나면 원문을 짧게 ENC로 보관하는 안을 다시 본다. PUB 등급과 키 회전 부담 때문에 지금은 채택하지 않는다 |

## 검증 방법
- 동시성: 한 방에 N명이 동시에 보내도 seq가 연속이고 유일하며, 순서가 커밋 순서와 같다.
- 멱등: 같은 `client_msg_id`로 동시에 두 번 보내면 메시지는 1건이고 두 응답의 seq가 같다.
- 마스킹: 센티널 금칙어를 보내면 `201`과 `masked=true`가 오고, 저장소·이벤트·푸시·로그 어디에도 원문이 없다(CH-AC13). 링크와 중복은 여전히 거절한다(CH-AC14).
- 재접속: 클라이언트가 중간 seq를 놓친 뒤 `resume`하면 빠짐없이 재생된다.
- 지연 측정: REST 쓰기 p95와 푸시까지의 종단 지연 p95를 기록해 WS 전송 도입 여부를 판단한다.

## 실서비스라면
채팅 전용 서비스(Redis Streams/Kafka 팬아웃)와 별도 메시지 저장소, 방 샤딩, 별도 저장소에 둔 읽음 상태를 쓴다.

## 재검토 조건
REST 쓰기 p95가 150ms를 넘을 때. 방당 쓰기율이 방 행 잠금 경합을 일으킬 때. ADR-031(이벤트 전달 계층)이 Redis Streams로 바뀌어 팬아웃 구조가 달라질 때.

## 관련 ADR
ADR-014, ADR-018, ADR-020, ADR-021, ADR-025, ADR-032(실시간 채널 모델), ADR-046, ADR-047

## 개정 이력
- 2026-11-05: 사용자 일괄 확정(U1)으로 Accepted. 같은 날 금칙어 처리를 마스킹으로 정했다(U17, 결정 8).
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 확정된 결정인데 남아 있던 "잠정, 사용자 확정 전" 표기를 지웠다. 결정 8의 "초기 금칙어 목록은 구현 시 사용자가 제공"을 2026-11-14 결정(빈 목록으로 시작, phases/04-chat §23)으로 바꿨다. 관련 ADR의 "ADR-032(P0 제안)"는 ADR-032가 Accepted라 "제안"을 뺐다. 2차 점검에서 구독 속도 한도를 P0 §6.8 정본대로 `room.join`·`room.leave` 합산 초당 5회로 고쳤다(전에는 `room.join`만 센다고 적었다).
