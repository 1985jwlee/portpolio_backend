# ADR-053: ws-gateway의 소켓 계층은 `Bun.serve`로 구현한다(BunServeRuntime)
- 상태: Accepted
- 날짜: 2026-11-11
- 구현: 2026-12-22 기준 아직 구현하지 않았다. `apps/ws-gateway`가 없고 S4-2에서 만든다. 클라이언트 메시지 스키마(`hello`, `ping`)만 `packages/protocol/src/ws/client-messages.ts`에 먼저 들어가 있다.
- 근거: S0-2 G2 Elysia 대 Bun.serve 비교(34회) · F14 §3.1(`SocketRuntime` 경계, D4) · ADR-022(G2) · ADR-052(`ActorContext` 주입)
- 증거: [`spikes/g2-elysia-compare/ENV.md`](../../spikes/g2-elysia-compare/ENV.md). 스크립트, 원시 결과, 환경, 커밋 `c5a5870`(코드)/`5f1c0e7`(결과)이 있다. 표기는 ADR-050 범례를 따른다.
- 관련 문서: [design/features/14-realtime.md](../design/features/14-realtime.md) §3.1 · [design/04](../design/04-ws-protocol.md) · [tech-stack §11.1](../domains/tech-stack.md)

## 맥락
F14는 `SocketRuntime` 경계 아래에 `ElysiaRuntime`과 `BunServeRuntime` 중 무엇을 둘지 G2에서 정하기로 했다. 비교 결과는 다음과 같다(개발 PC 한 곳, loopback, 합성 부하).
- Elysia **라우트**의 백프레셔 옵션은 6/6 무시됐다(격리 0/10, RSS +161~172MB).
- Elysia 위에 **앱 큐**를 올린 구성(B)은 `Bun.serve`(A)와 지연이 거의 같았다(SA 비율 1.38, SC 1.5로 기준선 근처). 다만 B는 **`ws.raw`로 내려가서** `getBufferedAmount()`를 읽고 보냈다.
- `ElysiaWS` 래퍼는 `getBufferedAmount`를 노출하지 않고, 이벤트마다 **새 래퍼**를 만든다(`adapter/bun/index.mjs`). `ws.data`도 사용자 연결 상태가 아니라 Elysia 컨텍스트다. 그래서 연결 상태를 `WeakMap<ws.raw>`로 우회해 들고 있어야 한다.
- ws-gateway는 `api`와 **따로 떨어진 앱**이라(ADR-001) 이 선택은 REST(Elysia)에 영향을 주지 않는다. 인증은 JWT가 아니라 세션 쿠키와 Origin 검사이고, 업그레이드 전에 끝난다(06·04).

## 결정
**`apps/ws-gateway`의 소켓 계층(`SocketRuntime`)은 `Bun.serve`의 `fetch`/`websocket`으로 구현한다. `ElysiaRuntime`은 만들지 않는다.**

## 설계 상세
- 연결 상태: `server.upgrade(req, { data })`로 `Conn`(ActorContext 포함)을 넣고 `ws.data.conn`으로 읽는다. 이벤트가 달라도 같은 `ws` 객체다.
- 업그레이드 사전 검사(Origin, 세션 쿠키, 연결 수 제한)는 `fetch` 핸들러에서 하고, 거부는 101 전에 401/403으로 돌려준다. 세션은 엔트리포인트가 풀어서 `ActorContext`로 넣어 준다(ADR-052 결정 4). 소켓 계층은 `identity`를 부르지 않는다.
- `/healthz`, `/readyz`, `/metrics`는 같은 `fetch` 핸들러에서 경로를 비교해 처리한다. 레이블은 고정 허용 목록(G5 `LabelPolicy`)에 있는 것만 쓴다.
- 백프레셔 정책은 앱 큐(64건/256KB, 넘으면 `4408`)가 정한다. `backpressureLimit`, `closeOnBackpressureLimit`은 안전망으로만 최상위에 둔다. 값은 앱 큐 상한보다 크게 잡고, 네이티브 종료는 `1006`만 보낸다는 점을 감안한다.
- 클라이언트가 보내는 메시지(`hello`, `ping`)는 Elysia의 typebox 검증을 거치지 않으므로 `@pf/protocol` 스키마로 `MessageCodec`에서 직접 검증한다. 이 스키마는 S1에서 `packages/protocol/src/ws/client-messages.ts`에 만들어 두었다.

## 대안과 기각 이유
- **ElysiaRuntime(`ws.raw` 어댑터)**: 이벤트마다 새 래퍼를 만들고 `raw`를 드러내는 비공개 내부 구조에 기대야 해서 마이너 업그레이드에도 깨지기 쉽다. 그 우회가 백프레셔와 연결 상태라는 핵심 경로에 들어간다. Elysia 플러그인의 이점(JWT, 스키마 검증)은 이 앱에서 쓰지 않는다.
- **결정 보류(S4-2에서 호스트 재측정과 함께 정한다)**: 비교를 더 해서 얻을 새 정보가 선택을 바꿀 가능성이 낮다. 보류하면 S4-2 설계를 두 갈래로 끌고 가야 하는 비용이 생긴다.

## 결과 (얻는 것 / 치르는 것)
- 얻는 것: 공개 API만으로 연결 상태와 버퍼를 확인할 수 있다. 비공개 구조에 기대지 않는다.
- 치르는 것: `/metrics` 같은 부가 라우팅과 요청 지표 계측을 `fetch` 안에 직접 써야 한다. G5는 Elysia 훅으로 시험했으므로 **`Bun.serve`용 계측은 아직 검증하지 않았다**. 클라이언트 메시지 검증도 직접 한다. api와 ws-gateway가 서로 다른 HTTP 계층을 쓰게 된다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| ws-gateway의 지표와 로깅이 api와 어긋난다 | 레이블 정책과 레지스트리는 공용 패키지에 두고 프레임워크 어댑터만 앱마다 둔다. S4-2 통합 시험에서 `/metrics` 출력을 확인한다 |
| 이 비교는 개발 PC, loopback, 합성 부하 한 곳의 결과다 | 호스트 G2(storm, churn, soak82m)는 2026-11-11에 PASS했다. Elysia 비교 자체의 호스트 재측정(약 85분)은 이 결정으로 빼기로 했고, S4-2 통합 시험에서 `Bun.serve` 구현이 호스트 기준을 넘지 못할 때만 다시 돌린다(design/11 S0 잔여 항목) |
| 래퍼 `send` 비용은 재지 않았다 | 어느 쪽을 고르든 B를 쓰지 않으므로 영향이 없다 |

## 검증 방법
S4-2에서 04 §7.1 시퀀스 통합 시험(업그레이드 거부 401/403, 4408 종료, 하트비트)을 하고 호스트에서 다시 잰다. **성공 기준**: 소크, 폭풍, 격리 시나리오가 `Bun.serve` 구현으로 통과한다(판정은 스크립트가 한다). **재검토 조건**: 호스트에서 `Bun.serve` 구현이 기준을 넘지 못할 때, 또는 Elysia가 `getBufferedAmount`와 연결 상태를 공개 API로 노출할 때.

## 실서비스라면
ws-gateway를 별도 서비스로 키울 때 소켓 계층이 프레임워크에 묶여 있지 않으니 Go 같은 다른 언어로 바꾸기(ADR-022 대안)가 쉽다.

## 재검토 조건
위 검증 방법의 재검토 조건에 더해, 관문 G2가 호스트에서 실패할 때(Go 교체를 검토한다).

## 관련 ADR
ADR-001 · ADR-022 · ADR-052 · ADR-050

## 개정 이력
- 2026-11-11: 작성. G2 Elysia 대 `Bun.serve` 비교 결과를 보고 사용자가 권장안을 받아들여 Accepted.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 위험과 완화의 "호스트 재측정(S0-2 잔여)에서 같은 시나리오를 다시 돌린다"를 현재 계획에 맞게 고쳤다. 호스트 G2는 2026-11-11에 PASS했고, Elysia 비교의 호스트 재측정은 `Bun.serve` 구현이 기준을 못 넘을 때만 한다(design/11 S0 잔여 항목, `spikes/host-remeasure/README.md`). 클라이언트 메시지 스키마가 이미 `packages/protocol`에 있다는 것을 적었다.
