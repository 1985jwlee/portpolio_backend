# ADR (Architecture Decision Records)

이 프로젝트의 결정 기록이다. 결정 하나에 파일 하나를 쓰고, 번호는 다시 쓰지 않는다. 결정이 뒤집혀도 파일을 지우지 않고 `Superseded by ADR-xxx`로 표시한다.
처음 입력은 두 가지였다. 초기 로드맵(원 계획안)과 인터뷰로 만든 첫 마일스톤 명세(`specs/portfolio-site.spec.md`)다. 원 계획안은 요지를 README 로드맵과 이 ADR들에 옮긴 뒤 폐기했다.

구조 문서: [아키텍처](../domains/architecture.md) · [데이터베이스 구조](../domains/database-schema.md)

## 읽는 법

- `상태`는 결정의 상태다(Proposed, Accepted, Superseded). 구현 여부와는 따로 본다.
- `구현`은 2026-12-22 기준(ADR-005·020·021은 2026-12-28 기준)으로 그 결정이 코드나 운영에 얼마나 들어갔는지다. 자세한 내용은 각 ADR 머리의 `- 구현:` 줄에 있다.
- 결정이 바뀐 경위와 날짜는 각 ADR 끝의 `개정 이력`에 모았다.
- 2026-12-28 현재 진행 상황: S0 스파이크, S1 기반 골격, S2 identity, 방명록(S3 서버와 S5-3 화면)이 끝나 공개 주소에서 운영한다. 실시간(S4) 이후의 나머지와 Phase 1~6은 설계만 있다. 단계별 상태는 [로드맵](../roadmap.md)에 있다.

## 인덱스 (최신이 위)

| 날짜 | ID | 요지 | 상태 | 구현 |
|---|---|---|---|---|
| 2026-12-24 | [ADR-055](ADR-055-bff-eden-treaty.md) | Next 를 전면 BFF 로 두고 api 호출에 Eden Treaty 를 쓴다(elysia 1.4.34 이상). 공개 REST 계약은 그대로, WebSocket 은 직행 | Accepted | 미구현(TD-20) |
| 2026-11-13 | [ADR-054](ADR-054-container-isolation-rootless.md) | 컨테이너 격리는 rootless Docker를 기본으로 한다. Bun은 `cap_drop ALL` 그대로 뜨고, nginx·Postgres는 cap 예외가 필요하다 | Accepted | 운영 적용 |
| 2026-11-11 | [ADR-053](ADR-053-ws-gateway-bun-serve.md) | ws-gateway 소켓 계층은 `Bun.serve`로 만든다. Elysia 래퍼는 `getBufferedAmount`를 노출하지 않아 `ws.raw` 우회에 기대야 한다 | Accepted | 미구현(S4) |
| 2026-11-11 | [ADR-052](ADR-052-extractable-monolith.md) | 추출 가능한 모놀리스. 모듈 계약 패키지, 경계 버전 정책, 격리 타입체크, 모듈별 마이그레이션, 추출 게이트 | Accepted | 대부분 구현(S1-18) |
| 2026-11-10 | [ADR-051](ADR-051-funnel-g14-measurement-results.md) | Funnel 관문(G14) 실측. WebSocket 통과, 유휴 960초 이상, 클라이언트 IP는 `X-Forwarded-For`만 신뢰, 대역폭 관찰 범위 0.5~2.5MB/s, 단일 출발지 동시 40개부터 리셋 | Accepted | 일부(결정 3) |
| 2026-11-06 | [ADR-050](ADR-050-evidence-rule.md) | 스크립트와 원시 결과(호스트 사양, 커밋 해시)를 커밋하지 않은 수치는 사실로 쓰지 않는다. 재현할 수 없으면 `참고값(재현 불가)`로 낮춘다 | Accepted | 관행으로 적용 |
| 2026-11-06 | [ADR-049](ADR-049-hot-cache-and-surge-control.md) | 핫 캐시와 몰림 대응. 병합 먼저, 보존은 열화 모드에서만, 단계적 열화 사다리, 기다리는 곳마다 상한, 방문자 상한과 대기실 | Accepted | 미구현(S4·S6) |
| 2026-11-04 | [ADR-048](ADR-048-mock-currency-and-mixed-payment.md) | 모의 통화(USDC·POINT). 첫 로그인 POINT 지급, 단방향 교환, 혼합 결제, 선택적 Solana 지갑 | Accepted | 미구현(Phase 3·6d) |
| 2026-11-04 | [ADR-047](ADR-047-chat-data-protection-retention.md) | 채팅 데이터 보호와 보관. 방 종류별 등급, CS 본문 암호화, 알림 전용 푸시 | Accepted | 미구현(6a·Phase 1) |
| 2026-11-04 | [ADR-046](ADR-046-cs-ticket-and-agent-assignment.md) | CS 티켓과 상담원 배정. 상태 머신, CAS 선점과 임대, 주문 연동 | Accepted | 미구현(6a) |
| 2026-11-04 | [ADR-045](ADR-045-chat-message-delivery.md) | 채팅 메시지 전달. REST 쓰기, 방별 순번, 멱등, 재개 | Accepted | 미구현(6a·Phase 1) |
| 2026-11-04 | [ADR-044](ADR-044-carrier-adapter-and-tracking.md) | 배송사 어댑터와 추적 모델 | Accepted | 미구현(6c) |
| 2026-11-04 | [ADR-043](ADR-043-outbound-saga-and-compensation.md) | 주문에서 출고까지의 사가. 하이브리드 조정과 보상 | Accepted | 미구현(6c) |
| 2026-11-04 | [ADR-042](ADR-042-dual-ledger-and-allocation.md) | 판매 재고와 물리 재고의 이중 원장, 2단계 할당 | Accepted | 미구현(6c) |
| 2026-11-04 | [ADR-041](ADR-041-price-feed-and-quote.md) | 시세 피드와 견적. 소스 교차 검증, fail-closed | Accepted | 미구현(Phase 3·5) |
| 2026-11-04 | [ADR-040](ADR-040-escrow-settlement-and-ledger.md) | 에스크로·정산 상태 머신과 복식 원장(원장 스키마 정본) | Accepted | 미구현(Phase 3·5) |
| 2026-11-04 | [ADR-039](ADR-039-payment-adapter-and-webhook-idempotency.md) | 결제 어댑터와 웹훅 멱등. 포트, 상태 머신, 승인은 트랜잭션 밖 | Accepted | 미구현(Phase 3·5) |
| 2026-11-04 | [ADR-038](ADR-038-stock-reservation-and-redis-role.md) | 재고 선점과 Redis의 역할. Redis 빠른 게이트와 DB CHECK 하드 게이트, 구매 확정 동기 갱신 | Accepted | 미구현(Phase 3) |
| 2026-11-04 | [ADR-037](ADR-037-simulated-points-ledger.md) | 모의 포인트 원장. 복식·추가 전용, 보상은 PENDING에서 확정 또는 박탈로 | Accepted | 미구현(Phase 2·3) |
| 2026-11-04 | [ADR-036](ADR-036-katago-analysis-worker.md) | KataGo 분석 워커. 별도 프로세스, 2단계 분석, 선점·임대 큐, 분석 CPU 최소화(결정 7) | Accepted | 미구현(Phase 2) |
| 2026-11-04 | [ADR-035](ADR-035-game-state-and-realtime-protocol.md) | 대국 상태 머신과 서버 권위, 재접속. 이벤트 로그가 진실이고 명령은 REST, push는 NOTIFY | Accepted | 미구현(Phase 1) |
| 2026-11-04 | [ADR-034](ADR-034-baduk-rules-engine.md) | 바둑 룰 엔진은 공유 TS 패키지로 직접 만들고, 라이브러리는 차분 시험 기준으로 쓴다(ADR-012 선정 절차의 결과) | Accepted | 미구현(Phase 1) |
| 2026-11-04 | [ADR-033](ADR-033-resource-budget-and-deploy-units.md) | 자원 예산과 배포 단위. 상시 60% 이하, CPU 예산 분리, 같은 이미지 유지 | Accepted | 일부(M1 최소판) |
| 2026-11-04 | [ADR-032](ADR-032-room-channel-model.md) | 룸 실시간 채널. `/ws/room` 세 번째 연결, push 전용 | Accepted | 미구현(6a) |
| 2026-11-04 | [ADR-031](ADR-031-event-transport-streams.md) | 이벤트 전달 계층은 Postgres를 정본으로 두고 Redis Streams는 Phase 3에서 소비자 단위로 판정한다(ADR-006 대체) | Accepted | 일부(S1-8) |
| 2026-11-04 | [ADR-030](ADR-030-service-boundary-criteria.md) | 서비스 경계 기준. 모놀리스를 유지하고 5축으로 판정해 KataGo만 분리한다 | Accepted | 미구현(판정 대상 없음) |
| 2026-11-04 | [ADR-029](ADR-029-license-and-content-rights.md) | 코드·설계 문서는 MIT, 개인 콘텐츠는 저작권 유보(CONTENT-LICENSE) | Accepted | 적용 |
| 2026-11-04 | [ADR-028](ADR-028-incident-response.md) | 보안사고 대응. 심각도 S1~S3, 증거 보존 우선, 비상 스위치 사다리, 자산별 런북, 비밀 스캔과 회전 리허설 | Accepted | 일부(S1-15) |
| 2026-11-04 | [ADR-027](ADR-027-server-logs.md) | 서버 기록. 로그 4종(앱·접근·감사·운영 상태), 파일 회전 7일 보관, 감사 행은 행위와 같은 트랜잭션 | Accepted | 일부(S1-11·S1-14) |
| 2026-11-04 | [ADR-026](ADR-026-data-protection.md) | 데이터 보호. 5등급 분류, 전송·해시·서명·백업·비밀 관리, 필드 암호화는 `report.note`만(AES-256-GCM, 키 ID와 회전) | Accepted | 일부(S1-12·S1-13) |
| 2026-11-04 | [ADR-025](ADR-025-query-layer.md) | 쿼리 계층. Drizzle 빌더가 기본이고, 같은 tx의 sql 템플릿(T1)과 트랜잭션 밖 별도 연결(T2)은 raw 레지스트리로 관리한다 | Accepted | 일부(S1-4) |
| 2026-11-04 | [ADR-024](ADR-024-redis-seam.md) | M1에서는 Redis를 빼고 포트 뒤에 도입 이음새만 둔다. 도입 기준과 장애 시 동작 | Accepted | 이음새만(S1-8) |
| 2026-11-04 | [ADR-023](ADR-023-operational-policies.md) | 운영 정책 선제 확정. 임대·백오프, 길이 상한, IP 미저장, 보관, 그림자 재구성, 2단계 폴백, 알림, 백업 | Accepted | 일부 |
| 2026-11-04 | [ADR-022](ADR-022-tech-stack-definition.md) | 전체 기술 스택 확정과 구현 초기 관문 G2~G14(G1은 Funnel로 바꾸며 폐기) | Accepted | 일부(S1·S2·최소 사이트) |
| 2026-11-03 | [ADR-021](ADR-021-concurrency-control.md) | 동시성. 처리 전 `processing` 선점(CAS), 임대, 토큰, 낙관적 버전 | Accepted | 일부(S1~S3) |
| 2026-11-03 | [ADR-020](ADR-020-inbox.md) | Inbox. 받은 메시지를 먼저 저장하고 선점해서 한 번만 처리한다 | Accepted | 운영 적용 |
| 2026-11-03 | [ADR-019](ADR-019-layered-architecture.md) | 모듈 내부 구조는 domain, service, usecase(usecase → service → domain) | Accepted | 대부분 구현(`usecase/event/`는 S3-4) |
| 2026-11-03 | [ADR-018](ADR-018-cqrs.md) | CQRS. 명령/조회 모델 분리, 읽기 모델은 프로젝션 테이블 | Accepted | 일부(검사만, 읽기 모델은 S3) |
| 2026-11-03 | [ADR-017](ADR-017-database-conventions.md) | DB 규약. 모듈별 쓰기/읽기 스키마, 스키마 간 FK 없음, inbox·선점 컬럼·version | Accepted | 일부(S1·S2) |
| 2026-11-03 | [ADR-016](ADR-016-payments-and-extensions.md) | 결제·정산(모의)과 Phase 6 확장은 순서대로, 독립 DoD로 | Accepted (부분 대체: ADR-039~041·032·042~047) | 미구현(Phase 5·6) |
| 2026-11-03 | [ADR-015](ADR-015-positioning-and-scope-rules.md) | 타깃 서사, 모의 면책, 외부 참고 금지와 비공개 범위 | Accepted | 규칙으로 적용 |
| 2026-11-03 | [ADR-014](ADR-014-deployment-and-zero-downtime.md) | CD, probe, 롤링 배포 중 소켓 재접속과 세션 복구, 에셋 캐시 | Accepted | 일부(수동 pull 배포) |
| 2026-11-03 | [ADR-013](ADR-013-milestone-scope-and-numbers.md) | M1은 전부 내되 A층부터 공개하고, 성능 수치는 측정한 뒤에만 쓴다 | Accepted | 진행 중(최소 사이트 선공개) |
| 2026-11-03 | [ADR-012](ADR-012-go-rule-library.md) | 바둑 룰은 라이브러리로 쓰고 선정은 Phase 1에서 한다 | Accepted (부분 대체: 라이브러리 사용은 ADR-034, 어댑터·시험 세트는 유효) | 미구현(Phase 1) |
| 2026-11-03 | [ADR-011](ADR-011-settlement-currency-usdc.md) | 정산 통화는 USDC, 시세는 스냅샷과 견적 유효시간 | Accepted | 미구현(Phase 3·5) |
| 2026-11-03 | [ADR-010](ADR-010-stock-consistency.md) | 재고는 Lua 원자 선점, 예약 TTL, outbox, 멱등 소비 | Accepted (부분 조정: ADR-038) | 미구현(Phase 3) |
| 2026-11-03 | [ADR-009](ADR-009-game-verdict-and-anticheat.md) | 승패는 룰 엔진이 즉시 판정하고 KataGo는 비동기로 사후 분석한다 | Accepted (개정 1 반영) | 미구현(Phase 1·2) |
| 2026-11-03 | [ADR-008](ADR-008-visitor-identity-and-abuse.md) | 익명 세션과 GitHub 로그인, 사후 신고·숨김, 7일 보관 | Accepted | 일부(S2 신원) |
| 2026-11-03 | [ADR-007](ADR-007-observability.md) | 관측은 Prometheus와 Grafana 읽기 전용 임베드 | Accepted | 미구현(S7) |
| 2026-11-03 | [ADR-006](ADR-006-event-delivery-layer.md) | 이벤트 전달 계층을 Postgres 폴링에서 Redis Streams 또는 Kafka로 | Superseded by ADR-031 | 대체됨 |
| 2026-11-03 | [ADR-005](ADR-005-outbox-idempotent-consumer.md) | Outbox. 쓰기와 이벤트는 한 트랜잭션, 수신 쪽은 inbox | Accepted | 운영 적용 |
| 2026-11-03 | [ADR-004](ADR-004-tech-stack.md) | Bun+Elysia, Next.js+R3F, WebSocket 단일, 공유 타입 | Accepted | 일부 |
| 2026-11-03 | [ADR-003](ADR-003-free-hosting.md) | 완전 무료 호스팅. 집 PC 단일 호스트(Oracle 미추진), Tailscale Funnel 노출(도메인 미구입), 정적 폴백과 수동 전환 대체 페이지 | Accepted | 일부(Funnel 운영, 폴백 없음) |
| 2026-11-03 | [ADR-002](ADR-002-runtime-compose-live-k3d-verified.md) | 라이브는 Compose, K8s는 로컬 k3d 검증본, Gateway API | Accepted | 일부(Compose 라이브) |
| 2026-11-03 | [ADR-001](ADR-001-modular-monolith.md) | 모듈러 모놀리스와 다중 엔트리포인트 | Accepted | 일부 |

## 원 계획안의 모순 13건과 그것을 닫은 ADR

| # | 원 계획안의 문제 | 확정 수정안 | ADR |
|---|---|---|---|
| 1 | 결제는 SOL, 에스크로는 USDC라 통화가 다르다 | USDC로 통일, 환산 KRW-USDC | 011 |
| 2 | "실시간 환율"과 "1시간 스냅샷"이 서로 맞지 않는다 | 스냅샷 + 견적 유효시간, 결제 시점 환율 기록, 주기 5~10분 | 011 |
| 3 | "오라클"이라는 이름을 잘못 썼다 | Price Feed(시세 피드) | 011 |
| 4 | KataGo가 승패를 승인한다 | 승패는 룰 엔진이 즉시 정하고 KataGo는 비동기 사후 분석만 한다. 보상은 상태로 관리한다 | 009 |
| 5 | 모놀리스인데 파드를 나누는 이유가 없다 | 단일 코드베이스 + 다중 엔트리포인트 | 001 |
| 6 | 사용자가 0명인데 K8s·Kafka는 과하다 | 선택 근거·트레이드오프·"실서비스라면"을 ADR에 기록 | 001·002·006 |
| 7 | ingress-nginx는 2026-03에 retire됐다 | Gateway API(HTTPRoute) | 002 |
| 8 | "TCP/IP 및 WebSocket"이 섞여 있다 | WebSocket 단일 프로토콜 | 004 |
| 9 | 근거 없는 "10,000+ TPS"를 적었다 | "목표 TPS"로만 쓰고 k6로 잰 뒤에 적는다 | 013 |
| 10 | 무중단을 주장하는데 관측·CD·probe·PDB·재접속 설계가 없다 | 이 항목들을 Phase 4에 넣었다 | 007·014 |
| 11 | DECRBY → Kafka → PG 사이에 정합성 공백이 있다 | Lua 선점 + 예약 TTL + outbox + 멱등 소비 | 005·010 |
| 12 | 타깃 포지션이 3개라 서사가 흩어진다 | 백엔드 중심 풀스택 엔지니어 | 015 |
| 13 | Unity WebGL 임베딩은 과하다 | three.js(R3F), 공유 타입 패키지 | 004 |

## 템플릿

```markdown
# ADR-NNN: 제목
- 상태: Proposed | Accepted | Superseded by ADR-xxx
- 날짜: YYYY-MM-DD
- 구현: YYYY-MM-DD 기준 구현 여부와 위치(한두 문장)
- 근거: 명세 FR/AC · 인터뷰 라운드 · 로드맵 Phase · 조사 결과

## 맥락
## 결정
## 설계 상세
## 대안과 기각 이유
## 결과 (얻는 것 / 치르는 것)
## 위험과 완화
## 검증 방법
## 실서비스라면
## 재검토 조건
## 관련 ADR
## 개정 이력
```
