# ADR-032: 룸 실시간 채널(`/ws/room` 세 번째 연결, push 전용, 도메인이 정책을 등록)
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 아직 구현하지 않았다. `/ws/room`은 6a(CS 채팅)에서 처음 만들고 대국 룸은 Phase 1에서 붙인다. 바탕이 되는 `apps/ws-gateway`와 `/ws/public`·`/ws/private`도 S4 예정이라 아직 없다.
- 근거: 사용자 결정(public/private 분리 연결) / ADR-018(CQRS, WS push) / ADR-014(재접속) / M1 04·F14 / M1 G1·G2 실측(G1은 Funnel로 바꾸면서 폐기, Funnel 경로 실측은 G14, ADR-051)
- 관련 문서: [phases/00 §6](../design/phases/00-platform-evolution.md), [design/04](../design/04-ws-protocol.md)

## 맥락
바둑과 채팅에는 특정 룸의 참가자와 관전자에게만 가는 메시지가 필요하다. M1의 `/ws/public`(모두에게 같은 메시지)과 `/ws/private`(세션 소유자 전용)로는 이런 메시지를 표현할 수 없다.

## 결정
0. **도입 시점(구현 순서 D24)**: `/ws/room`을 처음 쓰는 곳은 6a(CS 채팅)다. 대국 룸(`game:*`)은 구현 순서상 6d 다음인 Phase 1(바둑)에서 같은 연결에 추가한다. Phase 3~5는 `/ws/public`과 `/ws/private`만 쓴다.
1. **세 번째 연결 `/ws/room`을 추가한다.**
   - 세션이 있어야 연결할 수 있다. 익명 세션은 관전자로만 들어온다(U21). 대국 플레이어는 로그인해야 하고, 익명 연결은 역할별 슬롯 상한으로 로그인 연결과 따로 센다(features/14 RT-15).
   - 한 연결에서 `room.join`으로 여러 룸을 구독한다. 연결당 최대 8개다(제안).
   - 룸 키는 `<type>:<uuid>`(`game:`·`chat:`·`cs:`)다. 구독 속도는 `room.join`과 `room.leave`를 합쳐 초당 5회이고 넘으면 `4429`로 끊는다(P0 §6.8 정본 값).
2. **WebSocket은 push 전용으로 둔다.** 착수·채팅·신고 같은 쓰기는 멱등 키가 붙은 REST로 받고, 결과를 룸 채널로 push한다(ADR-018). 인바운드로 받는 메시지는 룸 도메인의 3종(`room.join`, `room.leave`, 휘발성 `typing`)에 연결 공통인 `hello`, `ping`을 더한 5개뿐이다.
3. **룸 순번과 재개**: 도메인에 자체 순번 로그가 있는 룸은 그 순번을 방 순번으로 쓴다.
   - (a) 대국은 `game_event`가 로그다. push는 fast lane `room_changed`로 한다.
   - (b) 채팅은 `chat` 메시지 표가 로그다(명령 쪽 방 카운터, ADR-045). push는 표준 경로(outbox → chat-broadcaster → NOTIFY)로 한다.
   - 둘 다 재생은 `RoomEventSource`로 하고 `room_log`에는 쓰지 않는다. `room_log (room_key, seq)`와 `room_seq`(M1 `change_log`를 일반화한 것)는 자체 로그가 없는 룸 종류를 위해 남겨 둔 자리이고, 지금은 해당하는 룸이 없다.
   - 이력이 없으면 도메인이 만든 스냅샷으로 복구한다. 정본은 도메인 표다.
4. **포트는 `realtime` 모듈이 소유한다.** `RoomAccessPolicy`, `RoomSnapshotProvider`, `RoomMessageMapper`, `RoomEventSource`(자체 순번 로그가 있는 룸의 재생 원천)가 여기에 속한다. 각 도메인 모듈은 `GameRoomPolicy`(game), `ChatRoomPolicy`(chat), `CsRoomPolicy`(support)를 구현해 `apps/ws-gateway/compose`에서 등록한다. 도메인이 포트를 정의하거나 game이 chat을 임포트하는 구성은 쓰지 않는다. 그래서 `realtime`은 어떤 도메인에도 의존하지 않는다.
5. **지연 예산은 룸 이벤트 p95 ≤ 250ms다(제안, 미측정).** 자체 순번 로그가 있는 룸(대국)은 명령 tx의 `NOTIFY room_changed`와 `RoomEventSource`를 기본 fast lane으로 쓴다. 경계 규칙 예외는 없다. 로그 없는 룸이 예산을 넘길 때 쓸 2차 대응 `realtime.AppendRoomLogInTx`는 쓰지 않고 남겨 둔다. 이것을 쓰려면 먼저 ADR-030을 개정해 허용 쌍 #11을 추가해야 한다(경계 규칙 R4).

## 설계 상세
presence는 `realtime`이 소유한다(P0 D19, `PresenceCounter` 포트). 도메인은 읽기 포트 `GetRoomPresence`, `IsParticipantConnected`로 조회만 한다.

아래 항목은 phases/00 §6에 정리했다.
- 프로토콜 확장: `ch:'room'`, `rm`, `room.join/room.leave`, `room.joined/snapshot/closed/error`, `replay.end`, 휘발성 `room.presence/typing`
- 권한 판정 시퀀스와 클래스 구조
- 연결·팬아웃·백프레셔 한도

총 연결 상한 `WS_MAX_CONNECTIONS`는 400이다(제안).

## 대안과 기각 이유
| 안 | 이유 |
|---|---|
| `/ws/private`에 다중화 | 재개가 없는 private의 단순함이 깨지고, 룸 트래픽이 몰리면 개인 흐름까지 늦어진다 |
| 룸마다 연결 | 연결 수가 폭증한다 |
| 모두 한 소켓 | public/private를 나누기로 한 사용자 결정과 맞지 않는다 |
| WS로 착수 전송 | CQRS·멱등·outbox 규약을 우회한다. 착수는 초 단위라 REST로 충분하다. 지연 예산을 넘기면 다시 본다 |

## 결과
- 얻는 것: 기존 채널은 그대로 두고 룸 장애를 따로 가둔다. 도메인을 늘릴 때 포트 구현만 등록하면 된다.
- 치르는 것: 탭당 소켓이 최대 3개가 된다. 정책 포트 구현이 필요하다. `room_log`를 쓰는 룸 종류가 생기면 그 로그와 카운터를 정리하는 잡도 필요하다(지금은 해당 룸이 없다, 결정 3).

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 룸 이벤트 지연 | 지연 예산 측정, fast lane |
| 권한을 잃은 뒤에도 메시지를 받음 | `RoomAccessPolicy` 재판정 후 `room.closed` |
| 룸별 카운터 행이 쌓임 | 룸 종료 1시간 뒤 정리하는 규칙 |

## 검증 방법
룸 재접속, 권한, 역할별 변환을 시험한다(08 §6 확장). 대국 룸에 연결 400개를 걸고 메모리와 지연을 잰다.

## 재검토 조건
지연 예산을 넘길 때. 룸당 구독자가 상한을 넘어야 하는 요구가 생길 때. 초 단위보다 짧은 실시간 입력처럼 WS로 명령을 받아야 하는 요구가 생길 때.

## 관련 ADR
ADR-003, ADR-014, ADR-018, ADR-022, ADR-030, ADR-053(ws-gateway 소켓 계층)

## 개정 이력
- 2026-11-05: 사용자 일괄 확정(U1)으로 Accepted.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 제목의 대시를 괄호로 바꾸고, 같은 게이트웨이를 다루는 ADR-053을 관련 ADR에 더했다. 2차 점검에서 더 고쳤다. 결정 0의 "구현 순서상 마지막인 Phase 1"은 Phase 1 뒤에 Phase 2와 6e가 있어 "6d 다음인 Phase 1"로 고쳤다(P0 D24). 구독 속도 한도가 `room.join`·`room.leave` 합산이라는 것을 P0 §6.8대로 적었다. 결과 절의 `room_log` 정리 잡은 결정 3(지금은 `room_log`를 쓰는 룸이 없다)과 맞게 조건부로 고쳤다. 근거의 G1에 Funnel 교체로 폐기됐다는 표시를 붙였다.
