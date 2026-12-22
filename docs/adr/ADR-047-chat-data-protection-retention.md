# ADR-047: 채팅 데이터 보호와 보관(방 종류별 등급, CS 본문 암호화, 알림 전용 푸시)
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 아직 구현하지 않았다. CS 채팅 보호는 6a, 대국 채팅 보관은 Phase 1에서 만든다. 지금 있는 것은 S1의 `FieldCipher`(AES-256-GCM, `v1` 봉투, `FIELD_KEYS`)뿐이다. 이 ADR이 전제하는 KEK/DEK 상향은 Phase 5 착수 전에 하고, 감사 행위자 역할(`AuditActorRole`)에는 아직 `agent`가 없다.
- 근거: ADR-008(보관·개인정보)·026(데이터 보호)·027(감사)·028(사고 대응) / README Phase 1·6 / design/04-ws-protocol. ADR-026의 재검토 조건 "개인정보를 수집하게 될 때"에 해당해서 만든 ADR이다.
- 구현 순서(P0 D24): CS 채팅 보호는 6a, 대국 채팅 보관은 Phase 1.
- 관련 문서: [phases/04-chat](../design/phases/04-chat.md) §7, [database-schema.md §9.1](../domains/database-schema.md)

## 맥락
M1에서 필드 암호화를 하는 곳은 `report.note` 하나였다. 저장하는 개인정보가 적다는 것이 이유였다(ADR-026). CS 채팅에서는 이 전제가 깨진다. 고객이 이름, 주소, 주문 번호, 연락처를 자유 텍스트로 적기 때문이다. 대국 채팅은 공개에 가까운 대화지만 개인정보가 섞일 수 있다. 그래서 세 가지를 정해야 한다.
- 본문을 어디까지 보호하는가
- WS로 푸시할 때 키가 어디에 드러나는가
- 얼마나 오래 보관하는가

## 결정
1. **방 종류별 본문 등급**
   - 대국 채팅(`game_players`, `game_spectators`)은 `PUB`이다. 방에 들어올 수 있는 사람이면 누구나 보는 대화라 평문으로 두고 짧게 보관한다.
   - CS 티켓 채팅(`support_ticket`)은 `ENC`다. 고객, 상담원, 관리자만 보는 개인 대화다. `body_enc`에 AES-256-GCM 봉투를 쓰고, AAD는 `chat.message.body_enc:<messageId>`다.
   - 키 방식: Phase 6 시점에는 P0 D13의 KEK/DEK 상향이 끝나 있다. 그래서 봉투는 `v2.<dekId>.…`이고 키는 `KEK_KEYS_FILE`에서 나온 DEK다. M1의 `FIELD_KEYS`/v1은 상향 전 설명이다.
2. **암호화 필드는 `chat.message.body_enc`와 읽기 사본 `chat_read.message_view.body_enc`, 그리고 `chat.report.snapshot_enc`(CS 방 신고 스냅샷)다.** P0 §9.5 통합표 #6·#7이고 둘 다 키 회전 대상이다. CS 방에는 평문 컬럼이 없다. 텍스트 메시지는 `CHECK`로 `body`와 `body_enc` 중 정확히 하나만 NOT NULL이게 한다. 예외는 `status='deleted'`인 묘비로, 이때는 본문 컬럼이 모두 NULL이다.
3. **CS 방의 WS 푸시는 알림만 보낸다. 재개·스냅샷 모드도 마찬가지다.**
   - 이벤트와 푸시에는 본문을 싣지 않고 `chat.notice {room, seq}`만 보낸다. 재개는 `room.joined{head}`와 알림 한 번이다. gateway는 `body_enc` 암호문조차 읽지 않는다.
   - 클라이언트가 REST(`GET /api/rooms/{id}/messages?after=`)로 본문을 받아 가면 api가 복호화한다. 읽기 모델 투영이 늦어 비어 있으면 짧게 백오프하며 다시 시도한다.
   - 그래서 키 재료(KEK/DEK, 상향 전에는 `FIELD_KEYS`)는 api와 worker에만 두고 ws-gateway에는 두지 않는다. 인터넷에 바로 붙은 프로세스에 키를 두지 않기 위해서다.
4. **outbox/inbox 페이로드와 `request_key.response_body`에도 CS 본문을 싣지 않는다.** 이쪽은 7일/24시간 보관하고 PUB을 가정한다(ADR-026 §9.1). CS 이벤트에는 메타데이터만 싣고, CS 전송의 멱등 재생 응답에는 `{messageId, seq}`만 담는다.
5. **보관 기간**: 대국 채팅은 대국 종료 후 30일(확정, U7), CS 채팅은 해결·종료 후 1년(확정, U7)이다. CS 채팅의 법적 보관 의무는 법무 검토가 필요하고 아직 확인하지 않았다. 기간이 지나면 삭제한다. 익명화가 아니라 행을 지우고, 읽기 모델은 이벤트 없이 정리한다. 이 정리는 database-schema §9 예외 목록에 올려야 한다.
6. **열람 감사**: 상담원이나 관리자가 CS 대화를 열면 감사 로그(`admin.support_conversation_opened`, category `admin`, `actor_role=agent|admin`)를 같은 트랜잭션에 남긴다. 기록은 대화 열람 세션당 1회다. 같은 `(actor, room)`의 첫 복호화 조회에서 남기고, 그 뒤 30분은 다시 남기지 않는다(윈도우는 제안). 조회할 때마다 쓰면 알림이 올 때마다 `audit_log`에 행이 쏟아진다. M1 `report_note_read`와 같은 "조회도 짧은 쓰기 tx" 패턴이다(ADR-027 확장). `actor_role` 열거에 `agent`/`operator`를 더해야 한다.
7. **삭제 요청(`DeleteMessage`)**
   - 발신자 본인이나 관리자가 삭제를 요청하면 한 트랜잭션에서 본문 컬럼을 NULL로 비우고 묘비(`status=deleted`, `deleted_at`)로 남긴다. 발신자 연결은 `purged:<uuid>`로 끊고 `chat.message_deleted`를 발행한다. 읽기 모델도 비운다.
   - `hold`(신고 보류) 방이나 법적 보존 대상이면 거절하고 사유를 남긴다. 이 정책은 법무 검토 후 정하며 아직 확인하지 않았다.
   - 신고 전에 지워 증거가 사라지는 일을 막으려고, 삭제된 본문은 기존 ENC 필드 `message.body_enc`에 72시간(제안, `quarantine_until`) 암호화해 격리한다. 격리본은 클라이언트, 읽기 모델, push, 이벤트로 나가지 않는다. 그 사이에 신고가 들어오면 신고 스냅샷으로 올리고, 아니면 NULL로 지운다. 새 ENC 필드는 만들지 않고, 기간은 법무 검토 후 확정한다.
   - 신고 스냅샷(`snapshot_enc`)에는 삭제가 소급되지 않는다. 증거 보존용이고 처리 후 90일 뒤에 지운다.
8. **로그**: 채팅 본문과 "방 id와 발신자의 결합"은 어떤 로그에도 남기지 않는다. `room_id`는 남겨도 되지만 본문과 표시 이름은 안 된다. `Redactor` 거부 목록에는 `body`와 `note`가 이미 있다.
9. **세션 행위자 키 익명화**: 세션은 7일이면 지워지는데 채팅은 30일에서 1년까지 보관한다. 그래서 `chat`이 `AnonymizeSessionData`를 등록해 `participant.actor_key`, `message.sender_key`, `report.reporter_key`의 `session:` 값을 `purged:<uuid>`로 바꾸고 `chat_read.participant_view`를 정리한다. 읽기 모델을 직접 쓰는 예외다(database-schema §9).

## 설계 상세

### 등급 표 (database-schema §9.1 확장안)
| 테이블.컬럼 | 등급 | 비고 |
|---|---|---|
| `chat.message.body` | PUB | 대국 채팅 방만. CS 방에서는 NULL |
| `chat.message.body_enc` | **ENC** | CS 방, 그리고 삭제된 plain 방 메시지의 72시간 격리본(`quarantine_until`). 평문 컬럼과 상호 배타 |
| `chat.message.sender_key` | PSD | 행위자 키. 클라이언트에는 방 범위 `sender_ref`만 보인다. 세션 만료 시 익명화 |
| `chat.participant.actor_key` | PSD | 세션 만료 시 익명화 |
| `chat.report.reporter_key` | PSD | 세션 만료 시 익명화 |
| `chat.report.snapshot_enc` | **ENC** | CS 방 신고 스냅샷(대국 방은 평문 `snapshot`, PUB) |
| `request_key.response_body` (CS 전송) | SYS | `{messageId, seq}`만. 본문 평문 금지 |
| `support.ticket.subject_code` | SYS | 고정 열거(자유 텍스트 제목 금지) |
| `support.ticket.customer_user_id`, `agent_user_id` | PSD | |
| `support.ticket.order_id` | PSD | 주문 id는 식별자다(주문 본문은 commerce 소유) |

### 알림 전용 푸시 경로
```mermaid
sequenceDiagram
    participant C as 고객 브라우저
    participant A as api
    participant DB as 쓰기 모델
    participant W as worker
    participant G as ws-gateway
    participant S as 상담원 브라우저
    C->>A: POST /support/tickets/{id}/messages (본문, CS 방 전용 경로)
    A->>A: FieldCipher.encrypt(본문, AAD)
    A->>DB: tx: message.body_enc, seq, outbox(메타만)
    W->>G: NOTIFY (본문 없음)
    G-->>S: chat.notice {room, seq}
    S->>A: GET /rooms/{id}/messages?after=seq-1 (비면 짧은 백오프 재시도)
    A->>DB: chat_read.message_view.body_enc 조회
    A->>A: FieldCipher.decrypt → CsRoomPolicy 권한 검사 → 감사 기록(열람 세션당 1회)
    A-->>S: 평문 본문 (no-store)
```

### 보관과 정리
| 데이터 | 보관 | 정리 방식 |
|---|---|---|
| 대국 채팅 메시지·읽기 모델 | 대국 종료 + 30일 | 배치 삭제(ADR-025). 이벤트 없는 읽기 모델 삭제는 예외 목록에 올린다 |
| CS 메시지·티켓 | 종료 + 1년(확정, U7) | 같음. 삭제 요청으로 지운 것은 묘비 |
| 신고된 메시지 스냅샷 | 신고 처리 + 90일(확정, U7) | 증거 보존용. 신고 처리 후 삭제 |
| `chat.read_marked` 이벤트 | outbox 7일 | 일반 이벤트 규칙 |

## 대안과 기각 이유
- **CS 본문을 평문으로**: M1 방식과 일관되지만, 개인정보가 섞인 대화가 DB 덤프와 백업에 그대로 드러난다. 필드 암호화가 이미 있어서 적용 비용도 낮다.
- **gateway가 복호화해 푸시**: 한 번에 바로 보이지만 키가 인터넷에 바로 붙은 프로세스로 간다. 알림과 REST 조회로 나누면 키 경계를 지킬 수 있다.
- **대국 채팅도 전부 암호화**: 공개에 가까운 데이터라 얻는 것이 적고, 팬아웃할 때 복호화 비용과 키 노출 범위가 커진다.
- **메시지를 보관하지 않음(휘발)**: 재접속 복구도 신고 증거도 불가능해진다.

## 결과
- 얻는 것: 개인 대화를 저장할 때 보호한다. 키가 gateway로 가지 않는다. 열람을 감사한다. 방 종류마다 보관 기간이 다르다.
- 치르는 것:
  - CS 대화는 푸시를 받은 뒤 REST로 한 번 더 조회해야 한다.
  - 채팅 암호화 필드(`body_enc`, `snapshot_enc`)가 P0 §9.5 통합표(논리 필드 7개, 컬럼 8개)에 들어간다. 그래서 ADR-026의 KEK/DEK 상향 재검토 조건("암호화 필드 3개 이상")을 충족하고, Phase 5 착수 전 상향(P0 D13)이 선행 조건이 된다.
  - 본문을 검색할 수 없다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 키를 잃어 CS 기록을 복구할 수 없음 | 키링 별도 보관(ADR-026), 회전 시 재암호화 잡 |
| 상담원이 과하게 열람 | 열람 감사와 지표, 관리자 정기 검토 |
| 푸시 뒤 REST 조회가 몰림 | 알림에 seq 범위를 담아 한 번에 가져오고 클라이언트에서 합친다. 조회 감사는 열람 세션당 1회 |
| 보관 정리가 신고 증거를 지움 | 신고된 방은 보류(hold) 플래그로 정리 대상에서 뺀다 |
| 법적 보관 의무와 삭제 요청이 충돌 | 법무 검토 후 정책을 정하고, 그 전에는 삭제 요청 처리를 보류 |

## 검증 방법
- 덤프 시험: CS 메시지 센티널이 DB 덤프, outbox, read model, 로그 어디에도 평문으로 없다(08 §2.0b 확장).
- 키 경계: ws-gateway 프로세스에 키 재료(Phase 5 상향 후에는 `KEK_KEYS_FILE`/DEK, 상향 전에는 `FIELD_KEYS`)가 로드되지 않는다(설정 스키마 시험).
- 열람 감사: 상담원이 대화를 열면 감사 행이 생기고, 트랜잭션을 롤백하면 함께 사라진다.
- 보관: 시간 경과 시험으로 정리 규칙이 동작하고 hold 플래그를 지키는지 본다.

## 실서비스라면
KMS로 키를 관리하고, 대화 검색용 보호 색인을 따로 두고, 개인정보 영향평가와 보관 기간 법무 확정을 거치고, 상담원 접근 승인 워크플로를 둔다.

## 재검토 조건
암호화 필드 통합표(P0 §9.5)의 KEK/DEK 상향이 늦어질 때(이 ADR은 상향이 끝났다고 전제한다). 법적 보관 기간이 확정될 때. 첨부 파일을 들일 때. 상담원이 외부 인력이 될 때.

## 관련 ADR
ADR-008, ADR-026, ADR-027, ADR-028, ADR-045, ADR-046

## 개정 이력
- 2026-11-05: 사용자 일괄 확정(U1)으로 Accepted.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 확정된 결정인데 남아 있던 "잠정" 표기를 지웠다. 상태 줄에 있던 ADR-026 재검토 조건 설명은 근거 줄로 옮겼다.
