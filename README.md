# portpolio_backend

방명록에 글을 남기면 글과 이벤트가 한 트랜잭션으로 저장되고, 별도 워커가 그 이벤트를 받아 공개 목록을 만듭니다.
화면은 평범한 방명록이지만, 이 저장소가 푸는 문제는 그 뒤에 있습니다. **중간에 프로세스가 죽거나 같은 이벤트가 두 번 와도, 저장된 글의 이벤트를 잃어버리지 않고 목록에는 한 번만 올리는 것**입니다.
설계부터 구현, 집 서버 배포까지 혼자 진행하고 있으며, AI 를 개발 도구로 씁니다([만든 방식](#만든-방식)).

**라이브: <https://qd.tail91f132.ts.net/ko>** (2026-12-28 확인)

1. [방명록](https://qd.tail91f132.ts.net/ko/guestbook)에 글을 남깁니다. 로그인하지 않아도 됩니다.
2. 새 탭에서 방명록을 다시 엽니다. 여기 보이는 글은 워커가 이벤트를 처리해 만든 목록에서 읽은 것입니다.
3. GitHub 로 로그인해 이름을 바꾸고 글을 하나 더 남깁니다. 먼저 쓴 글의 이름은 그대로 남습니다.

남긴 글은 누구에게나 보이고 직접 지울 수 없습니다. 삭제 요청은 [개인정보 안내](https://qd.tail91f132.ts.net/ko/privacy)를 봐 주세요. 집 서버 한 대로 운영하고 대체 페이지가 아직 없어, 서버가 멈추면 연결 오류가 보입니다.

> 면책: 이 프로젝트의 **결제·정산·포인트는 모의(시뮬레이션) / 테스트넷**이며 실제 금전 거래는 없습니다. 아직 설계만 있고 구현하지 않았습니다.

## 글 하나가 목록에 나오기까지

```mermaid
sequenceDiagram
    actor V as 방문자
    participant A as api
    participant DB as PostgreSQL
    participant D as worker 디스패처
    participant R as worker inbox 러너

    V->>A: POST /api/entries (Idempotency-Key)
    A->>A: 출처, 세션, 속도 제한, 형식 검사
    rect rgba(120, 160, 220, 0.15)
        Note over A,DB: 트랜잭션 1
        A->>DB: 글 저장 + outbox 에 entry.posted 기록
    end
    A-->>V: 201 + 저장된 글

    D->>DB: outbox 이벤트 선점 (임대 시간 + 토큰)
    rect rgba(120, 160, 220, 0.15)
        Note over D,DB: 트랜잭션 2
        D->>DB: outbox 발행 완료 + inbox 에 저장
    end

    R->>DB: inbox 메시지 선점 (임대 시간 + 토큰)
    rect rgba(120, 160, 220, 0.15)
        Note over R,DB: 트랜잭션 3
        R->>DB: inbox 처리 완료 + 목록용 표에 글 추가
    end

    V->>A: GET /api/entries
    A->>DB: 목록용 표만 조회
    A-->>V: 글 목록
```

디스패처와 러너는 1초 간격으로 일감을 확인합니다. 각 단계는 추적 번호와 함께 DB 에 기록되지만, 그 기록을 보여 주는 화면은 아직 없습니다. 배선은 [`pipeline.ts`](apps/worker/src/compose/pipeline.ts) 한 파일에 모여 있고, 전체 흐름은 [`entry-flow.test.ts`](apps/api/test/integration/entry-flow.test.ts)가 실제 워커 프로세스를 띄워 확인합니다.

## 어려운 부분과 코드 위치

| 이런 일이 생기면 | 이렇게 동작합니다 | 코드 | 시험 |
|---|---|---|---|
| 응답을 못 받은 방문자가 같은 글을 다시 보냄 | 같은 멱등 키면 새로 저장하지 않고 처음 응답을 돌려줍니다 | [`idempotent.ts`](packages/kernel/src/idempotent.ts) | [`entries.test.ts`](apps/api/test/integration/entries.test.ts) |
| 글을 저장하다가 이벤트 기록에서 실패 | 한 트랜잭션이라 둘 다 취소됩니다 | [`post-entry.ts`](modules/guestbook/src/usecase/command/post-entry.ts) | [`entries.test.ts`](apps/api/test/integration/entries.test.ts) |
| 같은 이벤트가 두 번 전달됨 | inbox 의 기본키가 두 번째를 걸러, 목록에는 한 번만 반영됩니다 | [`receive-message.ts`](modules/events/src/usecase/event/receive-message.ts) | [`inbox.test.ts`](modules/events/test/integration/inbox.test.ts) |
| 워커가 일감을 잡은 채 죽음 | 임대 시간이 지나면 회수해 다시 처리합니다. 늦게 깨어난 워커는 토큰이 달라 결과를 쓰지 못합니다 | [`reap-leases.ts`](modules/events/src/usecase/event/reap-leases.ts) | [`lease.test.ts`](modules/events/test/integration/lease.test.ts) |
| 여러 실행이 한 일감을 동시에 잡으려 함 | `FOR UPDATE SKIP LOCKED` 로 하나만 가져가고, 같은 글의 이벤트는 순서를 지킵니다 | [`inbox-claim.ts`](modules/events/src/adapter/postgres/raw/inbox-claim.ts) | [`claim.test.ts`](modules/events/test/integration/claim.test.ts) |
| 처리가 계속 실패함 | 간격을 늘려 재시도하고, 기본 8번째 실패에서 `dead` 로 남깁니다. 되살리는 일은 아직 사람이 합니다 | [`retry-policy.ts`](modules/events/src/service/retry-policy.ts) | [`inbox.test.ts`](modules/events/test/integration/inbox.test.ts) |
| 누군가 도배함 | 세션별 제한과 사이트 전체 제한을 함께 걸고, 급하면 명령 하나로 쓰기를 잠급니다 | [`guestbook-routes.ts`](apps/api/src/compose/guestbook-routes.ts) | [`guestbook-routes.test.ts`](apps/api/test/guestbook-routes.test.ts) |

왜 이렇게 정했고 무엇을 버렸는지는 결정 기록에 있습니다: [outbox](docs/adr/ADR-005-outbox-idempotent-consumer.md) · [inbox](docs/adr/ADR-020-inbox.md) · [선점과 임대](docs/adr/ADR-021-concurrency-control.md). 모듈 경계나 계층 규칙을 어기는 코드는 [CI](.github/workflows/ci.yml) 에서 막힙니다.

## 현재 상태 (2026-12-28)

| 상태 | 내용 |
|---|---|
| **배포됨** | GitHub 로그인·로그아웃, 방명록 조회·작성, 표시 이름 변경, 한국어·영어, 다크·라이트, 개인정보 안내 |
| **운영 방식** | 집 서버의 rootless Docker Compose + Tailscale Funnel. 이미지는 CI 가 만들고 서버 반영은 사람이 합니다. DB 마이그레이션 직전에 암호화 백업을 뜹니다([배포 런북](docs/design/19-live-deploy-runbook.md)) |
| **아직 없음 (M1 계획)** | WebSocket 실시간 반영, 이벤트 흐름 시각화 화면, 지표 대시보드, 이모지 반응, 글 수정·삭제·신고·숨김, 오래된 기록 정리, 매일 백업, 서버 중단 시 대체 페이지 |
| **설계만 있음 (이후 단계)** | 타임딜, 모의 결제·정산, CS 채팅, 풀필먼트, 바둑 |

**성능 수치는 아직 적지 않습니다.** 부하 측정을 하지 않았고, 스크립트와 원시 결과가 없는 숫자는 쓰지 않는 것이 이 저장소의 규칙입니다([ADR-050](docs/adr/ADR-050-evidence-rule.md)). 미룬 일과 알려진 한계는 [기술부채](docs/domains/tech-debt.md)에 있습니다.

## 기술 스택

- **지금 쓰는 것:** TypeScript, Bun, ElysiaJS, PostgreSQL 18, Drizzle, Next.js, nginx, Docker Compose, GitHub Actions
- **계획:** WebSocket, Prometheus + Grafana, k3d, three.js

버전은 [tech-stack.md](docs/domains/tech-stack.md), 고른 이유는 [ADR-022](docs/adr/ADR-022-tech-stack-definition.md)에 있습니다.

## 로컬에서 실행하기

Bun(버전은 [`.bun-version`](.bun-version))과 Docker 가 필요합니다.

```sh
bun install --frozen-lockfile
cp .env.example .env.dev   # 비밀번호, GitHub OAuth 키, 암호화 키를 채웁니다
bun run compose:up         # PostgreSQL
bun run db:migrate
bun run dev                # api + worker
```

DB 없이 도는 시험은 `bun test`, 규칙 검사는 `bun run check` 와 `bun run arch` 입니다. 통합 시험은 버려도 되는 PostgreSQL 주소를 `TEST_DATABASE_URL` 로 주고 `bun run test:integration` 으로 돌립니다. 웹까지 띄우는 방법은 [개발 환경](docs/design/02-dev-environment.md)에 있습니다.

## 만든 방식

먼저 설계하고 AI 를 이용해 구현합니다. **결정은 사람이 하고, AI 는 초안·시험 스크립트·구현을 맡습니다.** 누가 쓴 코드인지는 커밋의 `Authorship` 표기로 구분합니다(H 사람이 직접 작성, A AI 가 쓰고 사람이 수정, G AI 가 쓰고 사람이 검토). 단계별 역할과 증거 위치는 [개발 방식](docs/development-process.md)에 있습니다.

## 로드맵

M1 의 남은 기능(실시간·시각화·지표) → 타임딜 → 운영 고도화 → 모의 결제·정산 → 채팅 등 확장 → 바둑 순서입니다. 단계별 완료 기준과 증명하려는 역량은 [로드맵](docs/roadmap.md)에 있습니다.

## 더 읽을 것

| 보고 싶은 것 | 위치 |
|---|---|
| 결정의 근거와 기각한 대안 | [ADR 색인](docs/adr/README.md) |
| 구성 요소, 경계, 장애 모드 | [아키텍처](docs/domains/architecture.md) |
| 구현하다가 설계가 틀렸다고 드러난 사례 | [편차 로그](docs/deviation-log.md) |
| 요구 → 시험 → 코드 연결 | [추적표](docs/traceability.md) |
| 나머지 문서 전체 | [문서 지도](docs/README.md) |
| 다른 포트폴리오 | [overview](https://github.com/1985jwlee/overview) |

## 라이선스

- **코드, 설정, 설계 문서, ADR**: [MIT](LICENSE)
- **개인 콘텐츠**(자기소개·경력 문구, 사진, 개인 글 등 `apps/web/content/**`): **모든 권리 유보** — 범위와 서드파티 목록은 [CONTENT-LICENSE.md](CONTENT-LICENSE.md), 결정 배경은 [ADR-029](docs/adr/ADR-029-license-and-content-rights.md)
