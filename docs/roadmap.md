# 로드맵과 진행 상태

`README.md` 에 있던 목적, 목표, 증명하려는 역량, 단계별 진행 상태, 로드맵을 옮긴 문서다(2026-12-28). 다른 문서의 "README 로드맵"은 이 문서를 가리킨다.

> 면책: 이 프로젝트의 **결제·정산·포인트는 모의(시뮬레이션) / 테스트넷**이며 실제 금전 거래는 없다.

## 목적

- 백엔드 중심 풀스택 엔지니어로서 **실시간 통신, 이벤트 기반 정합성, 인프라·관측**까지 혼자 끝까지 만들 수 있음을 보인다.
- 대상 독자는 **다양한 스타트업의 채용 담당자·방문자**다. 이력서 서사는 "게임 클라이언트 8년 + 실시간/결제/인프라까지 혼자 설계·구현·배포"이다.
- **사이트 자체가 백엔드 작품**이다. 소개 문서가 아니라 방문자가 직접 써보는 라이브 데모가 증거가 된다.

## 목표

1. **직접 눌러볼 수 있는 라이브 URL**을 **0원(카드 불필요)** 으로 상시 공개한다. → [ADR-003](adr/ADR-003-free-hosting.md)
2. 결정을 말이 아니라 **기록**으로 남긴다. 선택 근거, 기각한 대안, "실서비스라면 이렇게 줄인다"까지 ADR 에 쓴다.
3. 수치는 **측정 후에만** 쓴다. 근거 없는 TPS·지연 숫자를 README 에 적지 않는다. → [ADR-013](adr/ADR-013-milestone-scope-and-numbers.md)
4. 각 단계는 **단독으로 포트폴리오에 쓸 수 있는 완료 기준(DoD)** 을 가진다. 중간에 멈춰도 결과물이 남는다.

## 진행 상태 (2026-12-28)

| 구간 | 내용 | 상태 |
|---|---|---|
| 명세·설계·결정 | [ADR](adr/README.md) 55건, [명세](../specs/portfolio-site.spec.md)(AC-001~040), [구현 수준 설계](design/00-system-overview.md) 00~18 | 완료 |
| S0 관문 스파이크 | WebSocket·DB 드라이버·마이그레이션·Funnel 경로 등을 실행으로 검증([`spikes/`](../spikes)) | 완료(잔여 항목은 [계획 §3](design/11-implementation-plan.md)) |
| **S1 기반 골격** | 모노레포, 오류·포트·설정·DB(UoW·모듈별 마이그레이션), 이벤트·감사, 필드 암호화, 구조화 로그, 생명주기, **경계·CQRS·순수성·계약 버전·마이그레이션 불변·비밀 스캔 검사**, CI 12잡 | **완료** — 로컬 실환경(WSL2·Docker) 확인 포함([TD-8](domains/tech-debt.md)) |
| **S2 identity** | 익명 세션·GitHub 로그인·로그아웃·표시 이름 변경·가드 체인·관리자 판정(`ADMIN_GITHUB_IDS`)·세션 일괄 폐기 CLI (S2-1~S2-6) | **완료(코드)** — 폐기된 세션의 WebSocket 연결 종료(`4401`)는 S4 몫. 잔여는 [TD-10~TD-16](domains/tech-debt.md) |
| 최소 공개 사이트 | `apps/web`(Next) + nginx + 이미지 2종(GHCR) + 운영 compose, 수동 pull 배포 | **배포됨(2026-12-19)** — 공개 주소에서 로그인·로그아웃, 보안 헤더, 방문자별 요청 제한, 재부팅 후 복귀를 확인했다([배포 런북 8-5절](design/19-live-deploy-runbook.md)). 미룬 것은 [TD-17](domains/tech-debt.md)·[TD-18](domains/tech-debt.md), 확인할 것은 [리스크](domains/risks.md) |
| **S3 방명록 수직 조각** + S5-3 화면 | 글 작성 → outbox → inbox → 읽기 모델 → 목록 API, 속도 제한, 쓰기 잠금 명령, 방명록 화면(ko/en, 다크/라이트), `/privacy` | **배포됨(2026-12-28)** — 남은 것은 [TD-23·TD-24](domains/tech-debt.md) |
| S4~S9 나머지 | 실시간 · 나머지 웹 화면 · 관측 · 자동 배포와 백업 · 인수 | 예정 |

## 증명하려는 역량

이 표는 **목표**다. 지금 배포된 것은 outbox·inbox·멱등 소비·재시도·dead 처리, 명령·조회 분리, 선점과 임대, 익명 세션과 GitHub 로그인, 속도 제한, Tailscale Funnel 과 Compose 운영이다. 낙관적 버전, 실시간 시각화, WebSocket, 공개 지표 화면, 신고·숨김, k3d 검증은 아직 없다.

| 역량 | 보여주는 방식 | 근거 |
|---|---|---|
| 이벤트 기반 정합성 | outbox + inbox, 멱등 소비, 재시도·dead-letter 를 실시간으로 시각화 | [ADR-005](adr/ADR-005-outbox-idempotent-consumer.md), [ADR-020](adr/ADR-020-inbox.md) |
| 아키텍처 | CQRS, domain · service · usecase 계층, 모듈러 모놀리스 | [ADR-018](adr/ADR-018-cqrs.md), [ADR-019](adr/ADR-019-layered-architecture.md) |
| 동시성 제어 | 처리 전 상태 선점(CAS) + 임대 + 낙관적 버전 | [ADR-021](adr/ADR-021-concurrency-control.md) |
| 실시간 통신 | WebSocket, 재접속·세션 복구, 서버 권위 상태 | [ADR-004](adr/ADR-004-tech-stack.md), [ADR-014](adr/ADR-014-deployment-and-zero-downtime.md) |
| 관측성 | Prometheus + Grafana 를 공개 임베드 | [ADR-007](adr/ADR-007-observability.md) |
| 인증·악용 방어 | 익명 세션 + GitHub 로그인, 속도 제한, 사후 신고·숨김 | [ADR-008](adr/ADR-008-visitor-identity-and-abuse.md) |
| 인프라 판단 | 무료 호스팅 조사(도메인 미구입, 집 PC + Tailscale Funnel), Compose 라이브 + K8s(k3d) 검증 | [ADR-003](adr/ADR-003-free-hosting.md), [ADR-002](adr/ADR-002-runtime-compose-live-k3d-verified.md) |

## 로드맵

각 Phase 는 독립 DoD 를 가진다. **M1 + Phase 3 + Phase 4 완료 시점부터 이력서 제출 가능**, 이후는 순서대로 병행·중단 가능.

> **Phase 번호는 식별자이고 구현 순서가 아니다.** 구현 순서는 아래 '순서' 열이다 — 타임딜(Phase 3)이 신호 대비 비용이 가장 좋고, 룰 엔진·3D 클라이언트·KataGo 실행 가능성의 위험이 큰 **바둑(Phase 1~2)은 뒤로** 둔다([P0 D24](design/phases/00-platform-evolution.md)). 모든 영역의 설계는 동결하지 않고 끝까지 완성하며, **각 Phase 착수 전에 '설계 재검토' 단계**(앞 Phase 구현에서 배운 것 반영, 독립 검토 포함)를 거친다.

| 순서 | 단계 | 내용 | DoD | 결정 |
|---|---|---|---|---|
| 0 | Phase 0 | 모노레포, 모듈 경계, ADR 템플릿, CI, 로컬 k3d + Gateway API 최소 배포 | `git push` → CI 통과 → 로컬 K8s 에 hello 서비스 배포 | ADR-001·002 |
| 1 | **M1** (Phase 0 직후) | 사이트 셸 + 방명록·이모지 + 이벤트 시각화 + WebSocket + 지표 대시보드 + 정적 폴백 | 명세의 인수 기준 AC-001~039 통과(공개는 A층 완성 시 먼저, B·C층은 이어서 — 2026-11-06 개정, [ADR-013](adr/ADR-013-milestone-scope-and-numbers.md)), 집 PC 단일 호스트(Tailscale Funnel, `*.ts.net` 주소) + 별도 주소의 수동 전환 정적 대체 페이지, 라이브 URL | [명세](../specs/portfolio-site.spec.md), ADR-003~008·013 |
| 2 | Phase 3 | 타임딜: Redis Lua 재고 선점(빠른 게이트) + Postgres CHECK(하드 게이트) → outbox → 멱등 소비, k6 부하 시험. **모의 화폐 원장(`ledger`) 도입 — 첫 GitHub 로그인 시 POINT 100,000 지급(USDC 는 원장 고정액 지급 없이 환경별 공급 — U24), USDC→POINT 단방향 교환(POINT→외부 환전 없음), 혼합 결제(포인트 먼저 차감 후 USDC; 시세는 고정 환율 소스의 스냅샷), 최소 에스크로(hold / release / refund)와 환불; 카드 결제·분쟁·정산·실제 시세는 Phase 5**. **라이브는 POINT 단독 결제로 닫는다(D1)** — USDC 다리·교환·혼합 결제는 코드와 로컬·시험 환경 시연까지만 두고, 라이브 노출은 6d 의 devnet 입금→원장 반영 브리지가 생긴 뒤이며 그때까지 라이브에서 100,000원 초과 상품은 숨기거나 'USDC 입금 후 구매 가능'으로 표기한다. **Redis 도입과 Streams 채택 판정은 이 단계** | 초과 판매 0건 + 부하 결과표 (+ 라이브: POINT 단독 구매·환불 시연 / 혼합 결제·교환 시연은 로컬·시험 환경) | ADR-010·013, [설계 P2](design/phases/02-commerce.md), ADR-031·038·040·048 |
| 3 | Phase 4 🎯 | 프로덕션화 — **간판: 롤링 배포 중 소켓 무손실 + 단일 호스트 포화점(knee) 실측**. 워크로드 분리, probe, 관측, CD, 에셋 캐시, 패키징. k3d 의 HPA·PDB 는 부가 증명(단일 호스트의 HPA 는 실제 용량 확장이 아니다) | README + 영상만으로 "무엇을·왜·얼마나 잘" 이해 가능 | ADR-002·007·014, [설계 P0](design/phases/00-platform-evolution.md) §10, ADR-033 |
| 4 | Phase 5 | 결제·정산(모의): PG 테스트 모드, 에스크로 흐름, 시세 피드. **착수 전 필드 암호화를 KEK/DEK 로 상향** | 결제 → 에스크로 → 정산 재현, 환율 고정 시점 기록 | ADR-011·016, [설계 P2](design/phases/02-commerce.md), ADR-039~041 |
| 5 | Phase 6 (6a~6d) | 확장(순서대로, 중단 가능): **6a CS 채팅**(범용 `chat` 코어 + `/ws/room` 도입) → **6b Passkey** → **6c WMS** → **6d Solana USDC 에스크로(devnet, 진행 확정 U13)** | 항목별 독립 DoD | ADR-016, [설계 P4](design/phases/04-chat.md)·[P3](design/phases/03-fulfillment.md), ADR-032·042~047 |
| 6 | Phase 1 | 바둑 실시간 코어. 1-A 서버·프로토콜(룰 엔진, 룸·대국·관전, 재접속, 대국 채팅 룸 종류 추가(채팅 코어·`/ws/room` 은 6a 에서 먼저 도입), SGF) → 1-B three.js 3D 클라이언트. **대국 명령은 REST, WS 는 push 전용(`/ws/room`)** | 두 브라우저에서 3D 대국 완료, 새로고침·끊김 후 복구, 관전자 동기화, **대국 채팅(끊김 후 순서대로 복구 · 중복 전송은 한 건 · 관전자 방은 대국 중 플레이어에게 비공개)**, 데모 영상 | ADR-004·012·014, [설계 P1](design/phases/01-baduk.md)·[P4](design/phases/04-chat.md)·[P0](design/phases/00-platform-evolution.md), ADR-032·034·035·045 |
| 7 | Phase 2 | KataGo 워커 + 바둑 보상 (보상 `PENDING → CONFIRMED/FLAGGED`; **모의 포인트 원장 `ledger` 는 Phase 3 에서 이미 도입**, 바둑 보상은 두 번째 포인트 출처). **분석 큐는 Postgres inbox 선점(Redis 없음)** | 대국 종료 → 비동기 분석 → 보상 확정 end-to-end, 실패·재시도 확인 | ADR-009, [설계 P1](design/phases/01-baduk.md) §9~10, ADR-036·037 |
| 8 | Phase 6e | **마작**(게임 규칙 플러그인, Phase 1 의 게임 프레임 재사용) — **보류**(U13 2026-11-05: 경계만 유지, 6d 는 진행) | 항목별 독립 DoD | ADR-016, [설계 P1](design/phases/01-baduk.md), ADR-034·035 |
