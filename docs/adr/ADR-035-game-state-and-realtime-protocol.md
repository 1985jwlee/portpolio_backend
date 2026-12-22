# ADR-035: 대국 상태 머신·서버 권위·재접속(이벤트 로그가 진실, 명령은 REST, push는 NOTIFY)
- 상태: Accepted
- 날짜: 2026-11-04 (REST 명령 모델로 개정)
- 구현: 2026-12-22 기준 아직 구현하지 않았다. Phase 1에서 만든다. 기댈 기반 가운데 `api`의 가드 체인(Origin → Session → Schema → Authorization. `RateLimitGuard`는 만들었지만 아직 라우트에 붙이지 않았다)과 익명을 `401 login_required`로 거절하는 `RequireLogin`은 S2에서 구현했고, outbox(S3), `ws-gateway`(S4), `/ws/room`(6a)은 아직 없다.
- 근거: 로드맵 Phase 1 DoD / ADR-009(판정은 서버가 즉시)·014(재접속·무중단)·018(CQRS, WS push)·021(CAS·버전)·023(NOTIFY 깨우기)·025(쓰기는 tx)·032(room 채널, P0)·045(채팅 전달: WS는 push 전용) / M1 G1·G2·G4 실측(G1은 Funnel로 바꾸면서 폐기), G14 실측(ADR-051)
- 구현 순서(P0 D24): Phase 1. 6a가 들여온 `chat` 코어와 `/ws/room` 위에 대국 룸(`game:*`)을 더한다. 선행: 6a.
- 관련 문서: [phases/01-baduk.md](../design/phases/01-baduk.md) §5, [phases/00 D8·D10](../design/phases/00-platform-evolution.md)

## 맥락
대국은 두 사람이 번갈아 두고 관전자가 따라온다. 서버가 규칙·시계·승패를 권위 있게 판정해야 하고, 새로고침이나 끊김 뒤에도 같은 상태로 돌아와야 한다.

M1의 원칙은 WebSocket은 서버→클라이언트 push 전용이고 쓰기는 `api`의 REST라는 것이다(ADR-018). 이전 안은 착수만 `/ws/room` 인바운드로 받는 예외를 뒀다. 그런데 채팅(ADR-045)과 공통 플랫폼 결정(P0 D8)이 "쓰기는 `api` 한 경로"로 정했으므로 대국도 이 원칙으로 되돌린다. 착수는 수 초에 한 번이라 REST 왕복으로 충분하다고 봤다. 당시 근거로 쓴 G1(Cloudflare 임시 터널) WS RTT 8/10/15ms는 Funnel로 바꾸면서 폐기됐다. Funnel 경로를 잰 G14에서는 개발 PC 기준 WS 왕복이 p50 69ms, p95 116ms, p99 153ms였다(ADR-051).

## 결정
1. **대국 상태의 진실은 DB의 `game_event`(대국별 `seq`, 추가 전용 로그)다.** `game` 행은 현재 국면의 스냅샷(`version`, 시계, 상태)이고, 둘은 같은 트랜잭션에서 갱신한다(ADR-025).
2. **대국 명령은 REST로 받는다.** 착수, 패스, 기권, 무르기 요청·응답, 사석 표시, 계가 확인, 재개가 여기에 든다(`POST /api/games/{id}/moves` 등). `Idempotency-Key` = `moveId`(uuid)가 곧 `game_event.move_id`다. `ws-gateway`는 읽기와 push만 하고 대국 상태를 쓰지 않는다. WS 인바운드는 룸 도메인 3종(구독 제어 `room.join`·`room.leave`, 휘발성 채팅 `typing`)과 연결 공통 `hello`·`ping`(M1 04)뿐이고, 나머지는 `room.error inbound_not_allowed`로 거절한다.
3. **순서는 행 잠금과 명령별 조건 CAS로 정하고, 경합 기준은 `seq`가 아니라 판 버전이다(3차 검토 B3·B20 정정, 2026-11-05).** 모든 명령은 `game` 행을 `FOR UPDATE`로 잠그고 조건을 다시 평가한 뒤 `UPDATE game SET … version=version+n, board_version=… WHERE id=$1 AND <명령별 조건>`을 실행한다.
   - 이전 안은 조건이 `AND version=$expected AND status='playing' AND turn=$color` 하나였다. 이러면 차례가 아닌 쪽의 기권과 무르기 수락, `scoring` 중의 계가 명령이 모두 0행이 된다. 또 `seq` 기준이라 상대가 무르기를 요청하거나 사석을 표시하기만 해도 제시간에 둔 착수가 `version_conflict`로 졌다.
   - ① `game.board_version`을 둔다. 국면·차례·단계가 바뀔 때만 +1 하는 단조 값이다. 명령별 조건은 이렇다.
     - 착수·패스: `status='playing' AND turn=$color AND board_version=$expectedBoardVersion`
     - 계가 명령: `status='scoring' AND board_version=$expectedBoardVersion`
     - 무르기·재개 응답: 대기 중인 요청의 `requestSeq` 일치
     - 기권: `status IN ('playing','scoring')`만 본다. 차례·버전과 무관하므로 내부 재시도도 필요 없다.
   - ② 조건이 안 맞으면 M1 코드 `409 version_conflict`(`details.current`: `seq`·`boardVersion`·`status`)를, 이미 끝난 대국이면 `409 game_over`를 돌려준다.
   - ③ `game.version`은 마지막 `game_event.seq`와 같다는 규칙은 그대로다. 종국 전이는 사유 행과 `finished` 행을 같은 트랜잭션에 쓰므로 seq가 2 늘어난다.
   - ④ `TimeoutSweeper`도 조회할 때 읽은 `version`과 비교하지 않고, 잠금 아래에서 조건(`status`, `deadline_at`)을 다시 평가한다.
   - 멱등은 `Idempotency-Key`/`request_key`와 `UNIQUE (game_id, move_id)`로 보장한다. 응답에 생성된 `event`를 실어서 요청자가 바로 화면에 반영하고, 뒤따르는 push에서 같은 `seq`는 중복으로 버린다. 명령별 조건 표는 [phases/01 §5.2](../design/phases/01-baduk.md).
4. **push는 fast lane으로 보낸다.** 명령 트랜잭션이 `pg_notify('room_changed', {room, seq})` 한 줄을 더하고(커밋 때 전달), 게이트웨이는 깨어나서 `RoomEventSource.after(room, lastSent)`로 `game_event`를 읽어 방 구독자에게 보낸다. `RoomEventSource`는 `realtime`이 소유한 포트이고 `game`이 구현한다(P0 ADR-032, 의존 역전). 읽기 모델 투영(`game_view`, 로비)만 outbox 경로(비동기)를 탄다. NOTIFY는 깨우기 신호일 뿐이라 유실되면 1초 폴링으로 메운다(ADR-023).
5. **동기화(재접속, 관전 입장)**: WS `room.join { room, resume? }` → `room.joined`와 스냅샷(`game` 행), 또는 `resume` 이후의 `game_event` 재생. WS를 못 쓰면 REST `GET /api/games/{id}`, `/events?after=`로도 같은 결과를 얻는다.
6. **시계는 서버가 정본이다.** `deadline_at`을 영속하고, 착수 시각은 `api`가 요청을 받은 시점(`receivedAt`)의 서버 시계로 확정한다.
   - REST 전송 지연은 착수한 사람의 시계에 들어가고 상대 시계에는 영향이 없다(상대 시계는 직전 `receivedAt`부터 흐른다).
   - push 도착 지연을 보상하려고 착수마다 `lagGrace` 0.3초(제안)를 더한다. 시간 초과 판정 시각 `timeoutAt = deadline_at + lagGrace`는 `TimeoutSweeper`와 착수 경로가 똑같이 쓴다.
   - 클라이언트는 `clock` push로 보간만 한다. 시간 초과는 DB의 `deadline_at`으로 확정하므로 서버를 다시 띄워도 유지된다.
   - `receivedAt`은 멱등 키별 `first_received_at`이다. 본 트랜잭션과 따로, 짧은 트랜잭션으로 `command_receipt`에 먼저 기록한다. 그래서 제시간에 받은 명령이 락 대기나 커밋 실패로 롤백되고 같은 키로 다시 와도 처음 받은 시각으로 판정한다.
   - 기권을 뺀 모든 플레이어 명령에 공통 시간 초과 가드를 둔다. `receivedAt > 현재 차례 deadline_at + lagGrace`이면 명령 대신 시간 초과로 전이한다. 시간이 다 된 쪽이 무르기 수락 같은 명령으로 시계를 되살리지 못한다.
   - 정비·장애 구간(라이브 `api`는 인스턴스 하나): 배포 스크립트가 `clock_freeze`를 열고 닫는다. 계획에 없던 장애는 worker가 `api` 생존 신호가 끊긴 것을 보고 같은 freeze를 연다. freeze 동안 스윕은 시간 초과를 선언하지 않는다. 끝나면 진행 중 대국의 `deadline_at`과 `turn_started_at`을 멈춘 시간만큼 미루고, 대국마다 `clock_adjusted` 이벤트를 남긴다. 30분(제안)을 넘는 장애는 복구 런북에 따라 진행 중 대국을 `abandoned`로 한꺼번에 끝낸다(3차 검토 B4).
7. **종국은 2단계이고 기본 판정은 없다(3차 검토 D3, 2026-11-05 사용자 결정으로 개정. P0 결정표의 D3과 다른 번호다).** 연속 패스 → `scoring`(사석 표시, 양측 확인) → `finished`.
   - 양측은 서버가 표시로 계산한 `scoreHash`(사석·중립점 표시 + 점수 내역)를 확인한다.
   - 사석 표시가 연속 2회 불일치하면 자동으로 재개한다. 횟수는 양측이 한 번씩 낸 라운드 기준이고 누적이 아니다.
   - 재개는 어느 쪽이든 요청할 수 있지만 상대가 수락해야 이뤄진다. 재개 상한(대국당 2회)은 요청·수락 재개에만 적용하고 자동 재개는 세지 않는다.
   - 재개 뒤 첫 수는 마지막에 패스한 쪽의 상대가 둔다. `scoring` 동안 착수 시계는 멈춘다.
   - `scoring` 시한(제안 10분)이 지나면 기본 판정 없이 착수를 재개한다(`scoring_timed_out` + `play_resumed`). 이전 안의 "모든 돌 생존으로 보고 영역 계가"(일본식이면 일본식 계가)는 사석 주인이 합의를 미룰수록 유리해지는 구멍이라 규칙과 상관없이 없앴다. 분쟁은 실제 착수로 푼다(재개 중에는 시계가 흐른다).
   - 시한 경과를 거쳐 끝난 대국은 레이팅 대국이면 보상에서 빼고 감사를 남긴다.
   - 새 돌 없이 자동 재개가 3회 연속되면 `abandoned`로 끝낸다(교착 방어, 제안).
   - 일본식 분쟁 재개 중 자기 집 안에 둔 수의 감점 처리는 규정서 확인이 필요하다(ADR-034).
   - `play_resumed`와 `scoring_timed_out`은 outbox 이벤트로도 발행한다. 접기(fold)에서 `play_resumed`는 연속 패스 카운트를 0으로 돌리는 표식이고, 무르기는 마지막 재개를 넘어가지 않는다.
   - 기권과 시간 초과는 바로 `finished`가 된다.
7a. **시간 초과 경합(S2)**: 스윕은 `deadline_at + lagGrace + commitMargin`(7초, 제안)이 지나고, 열린 `clock_freeze`가 없고, `api` 생존 신호가 신선할 때만 시간 초과를 선언한다. 착수 경로와 스윕 모두 `game` 행을 `FOR UPDATE`로 잠그고 조건을 다시 평가한다(스윕은 `version`을 비교하지 않는다). `receivedAt ≤ deadline_at + lagGrace`로 받은 착수는 커밋이 늦어도 이긴다.
7b. **이탈(S3)**: `abandoned`의 근거는 presence가 아니라 `game`이 소유한 신호다. 플레이어 heartbeat(`POST /api/games/{id}/heartbeat`, 20초)가 `game_player.last_seen_at`을 갱신하고, 양측 모두 grace(5분, 제안)를 넘겨 멈추면 이탈로 본다.
7c. **무르기(U11, 2026-11-05 사용자 결정)**: 비레이팅 대국에서만 하고, 상대가 동의해야 한다. `POST …/undo-requests` → 상대의 `undo-accept`/`undo-decline`.
   - 되돌림은 로그를 고치지 않고 새 이벤트(`undo_requested`·`undo_accepted`·`undo_declined`)로 남긴다. 상태는 이벤트를 접어 유효 수열을 만드는 방식으로 되돌린다. 세 이벤트 모두 `seq`/`version`을 하나씩 쓰므로 `version == seq` 규칙이 유지되고, 되돌려도 `seq`는 늘어난다.
   - 범위는 요청자의 마지막 착수 직전까지(1~2수)이고, 되돌린 뒤 차례는 요청자다. 플레이어별 요청 3회, 응답 대기 30초, 대기 요청 1건(모두 제안값). 대기 중에 착수·패스·기권이 들어오면 요청은 `superseded`로 닫힌다.
   - 시계는 되감지 않는다. 수락 시각에 시계가 흐르던 쪽에는 그동안의 경과를 착수처럼 청구한다(증분·`lagGrace` 없음). 되돌려서 없어지는 수가 받은 피셔 증분은 회수한다(0 하한). `deadline_at`은 요청자의 남은 시간으로 다시 계산한다. 두 색에 청구한 시간의 합이 대국 중 흐른 벽시계 시간과 같게 유지된다(3차 검토 B10).
   - 수락 이벤트는 `removed`·`restored`·`captures`를 싣고, 스냅샷은 유효 수열을 실어서 스냅샷으로 들어온 클라이언트도 적용할 수 있다(B11).
   - 레이팅 대국은 허용하지 않으므로(`undo_not_allowed`) 보상 자격과 KataGo 분석 입력에 영향이 없다. 방어적으로 `game.finished.undoCount = 0`을 자격 조건에 둔다.
   - 재접속자와 관전자는 같은 접기 결과를 받는다. 상세는 [phases/01 §4.5](../design/phases/01-baduk.md).
7d. **플레이어는 로그인해야 한다(U21, 2026-11-05 사용자 결정. 권장안은 익명 비레이팅 허용이었다).** 레이팅·비레이팅 모두 GitHub 로그인 사용자만 플레이어가 된다. 도전 개설·수락과 모든 대국 명령 REST에 가드 `RequireLogin`을 걸고, 익명은 `401 login_required`로 거절한다. 로그인했지만 권한이 모자라면 `403 forbidden`이다. 익명 세션은 관전만 한다(`/ws/room` `room.join`으로 공개 대국 관전 구독, `/ws/private`은 자기 흐름 전용). 익명 비레이팅 대국은 없앴다. 남은 모더레이션 우회 위험은 익명 관전자(세션을 새로 받아 뮤트를 피하는 것)이고, 채팅 정책은 P4가 정본이다.
8. 대국 상태 전이는 `Ruleset` 전략과 분리된 도메인 서비스가 판정한다(순수 함수, 시계와 난수는 포트).

## 설계 상세
상태 머신, REST 계약, WS 메시지, 시퀀스, 시계 공정성, 지연 예산은 [phases/01-baduk.md](../design/phases/01-baduk.md) §4~5가 정본이다. 이 ADR은 선택한 이유만 남긴다.

**지연 예산**: 착수자의 클릭부터 상대 화면에 push가 닿기까지 p95 ≤ 250ms(P0 D10, 제안, 측정 안 함). 처음 낸 구간별 추정은 다음과 같고 합은 40~140ms(추정)였다. 다만 터널 구간이 폐기된 G1 값이라 Funnel 경로에서는 이 합을 그대로 쓸 수 없다.
- 터널 편도 5~15ms: 폐기된 Cloudflare 임시 터널 G1 측정값의 절반이다. Funnel에는 맞지 않는 값이다. G14(ADR-051)에서 잰 Funnel WS 왕복은 개발 PC 기준 p50 69ms, p95 116ms다. 터널 구간과 합계는 Phase 1 설계 재검토에서 G14 값으로 다시 계산한다.
- api 처리 10~25ms(추정).
- NOTIFY 도착 p50 0.31ms, p99 8~17ms(G4 측정).
- 팬아웃 p50 2.6~3.7ms, p99 7~65ms(G2 소크 측정).

표준 경로(outbox→inbox→broadcaster→room_log)를 타면 30~100ms(추정)가 더 들어 예산에 가까워진다. Funnel 구간이 G1 추정보다 길어서 여유는 더 줄어든다. 그래서 대국 룸은 fast lane을 기본으로 한다. Phase 1 부하 시험에서 표준 경로가 p95 150ms 이하로 나오면 fast lane을 없앨 수 있다.

## 대안과 기각 이유
- **착수를 WS 인바운드로 받기(이전 안)**: 왕복은 조금 짧다. 하지만 `ws-gateway`에 DB 쓰기와 명령 usecase가 들어와 M1의 읽기 전용 모델이 깨지고, 쓰기 경로가 둘이 되어 가드 체인(Origin, 속도 제한, 멱등)·감사·배포 격리를 두 번 구현해야 한다. 착수 빈도가 낮아 얻는 것이 없다. 기각했고, 지연 예산 초과가 측정되면 다시 본다(재검토 조건).
- **프로세스 메모리의 단일 작성자(actor)가 상태를 쥐기**: 재시작이나 수평 확장 때 상태가 사라지고, ADR-014의 "상태는 프로세스 메모리에 두지 않는다"에 어긋난다.
- **Redis에 대국 상태**: ADR-021이 선점은 정본 DB 안에서 한다고 정했다. 이 규모에서는 지연 이득이 필요 없다.
- **착수마다 outbox → inbox → broadcaster → `room_log` 경유**: 홉이 4~5개 늘어 예산 여유가 작다(위 추정). 대국 룸만 fast lane을 쓰고 채팅은 표준 경로를 쓴다.
- **명령이 `realtime.AppendRoomLog`를 호출(P0 §6.7의 fast lane 예외)**: `game_event`가 이미 방 로그라 같은 내용을 한 번 더 쓰게 되고 경계 규칙 예외도 늘어난다. `RoomEventSource` 포트로 대신하고 `AppendRoomLog`는 쓰지 않는 예약 이름으로 둔다. 쓰게 되면 `AppendRoomLogInTx`로 이름을 바꾸고, ADR-030 개정과 함께 허용 쌍 #11을 추가한다.
- **무르기를 `move_played` 행 삭제·갱신으로 구현**: 로그가 추가 전용이고 `seq`가 단조 증가해야 재생·동기화·`version == seq`가 성립한다. 지우면 구독자가 이미 받은 이벤트와 어긋난다. 기각하고 새 이벤트와 접기로 한다.
- **일방 무르기(상대 동의 없음), 레이팅 대국 무르기 허용**: 일방 무르기는 시간 끌기나 분석 회피 수단이 되고, 레이팅 대국에서 허용하면 보상과 분석의 신뢰도가 떨어진다. 기각했다(비레이팅 + 상대 동의).
- **익명 비레이팅 대국 허용(Claude 권장안)**: 진입 장벽은 낮지만 뮤트·신고 우회가 대국 경로까지 넓어진다. 사용자가 로그인 필수로 바꿔 기각했다.
- **고정 지연 보상 없음 / RTT 기반 가변 보상**: 보상이 없으면 느린 회선이 구조적으로 불리하다. RTT 기반 가변 보상은 RTT 측정 신뢰도와 REST 전용 클라이언트 적용 문제가 있어 측정 뒤로 미룬다.

## 결과
- 얻는 것: 쓰기 경로가 `api` 하나로 모여 가드·멱등·감사를 그대로 쓴다. `ws-gateway`는 M1과 같이 읽기·push 전용이라 격리와 배포가 단순하다. 재시작·재접속에 강한 상태와 낮은 push 지연을 얻는다.
- 치르는 것: 착수가 REST 왕복이라 WS 인바운드보다 요청 헤더 비용이 든다. 시계 공정성 때문에 `receivedAt`·`lagGrace` 규칙이 필요하고, `RoomEventSource` 포트와 `room_changed` NOTIFY 채널이 늘어난다. `game_event` 보관·정리 규칙도 필요하다. 쓰기 스키마인 `game_event`를 `ws-gateway`·`SyncGame`·`GET …/events`가 읽는 것은 CQRS의 문서화된 예외 X1이다(방 로그라서 복제하지 않는다, P0 §2.4에 등재).

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 핫 행(`game`) 경합 | 대국당 두 명뿐이라 경합은 착수·시간 초과·기권 사이에서만 난다. CAS로 해결 |
| 시계 조작, 지연 | 서버 시계가 정본, 클라이언트 시각은 믿지 않음, `receivedAt` 기준, `lagGrace` 고정 상한(착수당 0.3초) |
| REST 지연으로 체감이 나쁨 | `T_click→peer`·`T_commit→push` 측정, 넘치면 원인을 나눠 본다(Funnel/api/게이트웨이). 그래도 모자라면 WS 인바운드 재검토 |
| 요청 폭주 | 세션 속도 제한 `write.game`(초당 5건), 가드 체인 재사용 |
| 무르기 남용(반복 요청, 시간 끌기) | 비레이팅만, 플레이어별 3회, 대기 1건·30초, 시계를 되감지 않음 |
| 접기 결과와 스냅샷 불일치 | `positionHash`(16진 문자열, 엔진 버전 스냅샷) 검증, 재생 동등성 시험(AC-BD-22), 재개 수열 접기 속성 시험(AC-BD-30) |
| 차례와 무관한 이벤트 때문에 제시간 착수가 짐 | 판 버전 CAS, `first_received_at` 별도 tx, 공통 시간 초과 가드(AC-BD-25~27) |
| 단일 `api` 재배포·장애 중에 시계가 흐름 | `clock_freeze`와 `clock_adjusted` 보정, 생존 신호 단절 감지, 장기 장애 런북(AC-BD-28) |
| 계가 분쟁을 끌어서 이득을 봄 | 기본 판정 폐기 → 시한이 지나면 착수 재개, 시한 경과 종국은 레이팅 보상 제외(AC-BD-08) |
| 이중 접속(탭 두 개) | 같은 참가자의 여러 탭 허용, 착수는 CAS/멱등으로 한 번만 반영 |
| NOTIFY 유실 | 구독 중인 방 1초 폴링, 순번으로 정확성 보장 |

## 검증 방법
- 무르기 경합(요청·수락·만료·착수)과 재생 동등성(AC-BD-21~23), 익명 가드(AC-BD-24).
- 동시 착수, 시간 초과 경합, 재시작, 끊김 카오스 시험(phases/01 §15). 재생 동등성(이벤트 재생 결과 = 스냅샷), `lagGrace` 경계 속성 시험.
- 게이트웨이 인바운드 거절 시험(AC-BD-16), push 지연 p95 측정(AC-BD-17).
- 판 버전·재전송·공통 가드 결정적 시험(AC-BD-25~27), `clock_freeze` 보정(AC-BD-28).
- 무르기 전후 총 경과 시간 보존, 재개 수열 접기 속성 시험(AC-BD-29·30). 설계 단계에서 보드 없는 모형으로 무작위 열 20,000개를 돌려 성립을 확인했다(phases/01 §4.5).

## 실서비스라면
대국 서버를 방(룸) 단위로 샤딩해 떼어 내고, 이벤트 소싱은 Kafka 계열 로그로 넓히고, 부정행위 탐지는 별도 파이프라인으로 둔다. 1초 미만 단위의 실시간 입력이 필요하면 전용 실시간 서버로 명령을 받는다.

## 재검토 조건
`T_click→peer` p95가 250ms를 넘고 원인이 REST 왕복으로 확인될 때(WS 명령 도입 재검토). 동시 대국 수나 지연 목표가 CAS/NOTIFY 구조로 맞지 않을 때. 핫 행 경합 지표가 높을 때. fast lane 제거 조건(표준 경로 p95 ≤ 150ms)이 측정될 때.

## 관련 ADR
ADR-009, ADR-014, ADR-018, ADR-021, ADR-023, ADR-025, ADR-032, ADR-034, ADR-036, ADR-037, ADR-045, ADR-051

## 개정 이력
- 2026-11-04: 작성. 착수만 WS 인바운드로 받던 이전 안을 REST 명령 모델로 고쳤다(날짜 줄의 "개정").
- 2026-11-05: U1 사용자 일괄 확정으로 Accepted. 같은 날 D3(기본 판정 폐기), U11(무르기, 결정 7c), U21(플레이어 로그인 필수, 결정 7d), 3차 검토 B3·B4·B10·B11·B20(판 버전 CAS, `clock_freeze`, 무르기 시계 청구)을 반영했다.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 상태 줄의 확정 설명을 개정 이력으로 옮기고 "결정 (제안)" 제목을 "결정"으로 고쳤다(개별 값의 "제안" 표시는 그대로 둔다). 내용 변경 두 가지: ① 결정 7d의 가드 이름과 응답을 `RequireUser`/`403 login_required`에서 `RequireLogin`/`401 login_required`로 고쳤다. S2-3에서 `RequireLogin`을 구현하고 익명을 401로 거절하기로 했고(DV-059, `apps/api/src/compose/guards.ts`), phases/01 §5.2도 커밋 `6a9d797`에서 같이 바뀌었다. ② 맥락과 지연 예산에 G14 Funnel 실측(ADR-051)을 적었다. G1 터널 값은 폐기됐고 G14에서 재측정한다던 항목은 측정이 끝났으므로, 터널 구간 추정은 Phase 1 설계 재검토에서 다시 계산해야 한다고 적었다. 2차 점검에서 지연 예산 절의 합계 40~140ms가 G1 기준으로 낸 옛 추정이고 Funnel 경로에는 쓸 수 없다는 것을 합계 문장에서 바로 밝히고, 표준 경로 판단에도 Funnel 구간이 더 길다는 점을 덧붙였다(G14, ADR-051). 새 합계는 내지 않았다. 결정 7의 "D3"이 P0 결정표의 D3이 아니라 3차 검토 항목(커밋 `552efb7`)이라는 것과 근거의 G1이 폐기됐다는 것을 적었다. 구현 줄의 가드 체인 서술을 실제 라우트 구성에 맞췄다.
