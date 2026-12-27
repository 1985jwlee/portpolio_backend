# CLAUDE.md — 저장소 가이드

**이 저장소가 무엇인지**만 담는다. 저장소에 단 하나뿐인 `CLAUDE.md` 다.
판정에 쓰는 것(스택 선택·파이프라인·운영 방침)은 `~/.claude/rules/AGENT.md`, 코딩 규칙은 `~/.claude/agent-rules/` 가 정본이다.

## 1. 개요

portpolio_backend — 포트폴리오 백엔드 저장소. 소개는 `README.md`, 단계별 진행 상태와 로드맵은 `docs/roadmap.md`, 사람과 AI 의 역할은 `docs/development-process.md`, 문서 색인은 `docs/README.md`.
도메인 지식은 `docs/domains/` 에 두고 여기에는 포인터만 둔다(문서를 만들면 아래 표에 한 줄 추가).

| 디렉토리 | 무엇을 하나 | 도메인 문서 |
|---|---|---|
| `apps/api`, `apps/worker` | HTTP(`/healthz`·`/readyz`·`GET /api/me`·`GET /api/auth/github`·`GET /api/auth/github/callback`·`POST /api/auth/logout`·`PUT /api/me/profile`·`POST /api/entries`·`GET /api/entries`)·백그라운드 프로세스(outbox 디스패처·inbox 처리)·운영 명령(`admin revoke-sessions`·`admin write-lock`)과 조립 루트(`apps/api/src/compose/`·`apps/worker/src/compose/`) | `architecture.md` |
| `packages/{kernel,config,db,infra,testkit,protocol}` | 공통 기반: 오류·포트·설정·DB·어댑터·시험 도구·계약 스키마 | `architecture.md`, `tech-stack.md` |
| `modules/{events,events-contract,observability}` | 감사·이벤트(outbox·inbox 전달) 모듈과 그 계약, 관측(로그·지표·상태) | `database-schema.md` |
| `modules/guestbook` | 방명록 글 작성·목록·읽기 모델 프로젝터·쓰기 잠금(S3). 화면은 `apps/web` | `database-schema.md`, `architecture.md` |
| `apps/web` | Next 웹(ko/en·다크/라이트, 로그인·로그아웃·이름 변경, 방명록 목록·작성, `/privacy`, `/healthz`, 요청마다 CSP nonce)과 api 로 넘기는 BFF 전달자(`/api/[...path]`, nginx 상류 전환 전)·Eden 클라이언트·훅. 실시간 화면은 아직 없다 | `architecture.md`, `tech-debt.md`(TD-17·TD-20) |
| `scripts/` | 경계·분류·추적·계약 버전·마이그레이션·저장소 보안 권고(`check:advisories`) 검사와 `db:*`·`worker` 도구. 로컬 실기 검증 `verify:local`(`scripts/verify-local/`)·같은 출처 개발 proxy `dev:proxy`·소개용 스크린샷 `screenshots`·운영 로그 이슈화 `ops-log:issues`(`scripts/ops-log/`)·공개 주소 확인 `live:check` | `tech-debt.md`(TD-18) |
| `infra/compose/`, `infra/docker/`, `infra/nginx/` | 로컬 compose(postgres 18, 호스트 포트 55432) · 운영 compose(`compose.live.yaml`) · 서버·웹 이미지(`Dockerfile.*`) · nginx 설정 | `tech-stack.md`, `architecture.md` |
| `docs/portfolio/screenshots/` | 소개용 사이트 화면 3장(실제 빌드, `/api/me` 는 고정 응답)과 촬영 조건·재생성 법. 설계 목업과 별개 | `docs/portfolio/screenshots/README.md` |
| `modules/identity` | 익명 세션·GitHub 로그인·로그아웃·표시 이름 변경(S2-1~S2-3), 관리자 판정(S2-4), 세션 일괄 폐기(S2-6) | `database-schema.md` |

## 2. 저장소 전체 도메인 문서

| 문서 (`docs/domains/`) | 언제 펼치는가 |
|---|---|
| `tech-stack.md` | 스택·버전·도구·구현 초기 관문. 의존성 추가·교체 전 |
| `architecture.md` | 구성·경계·흐름·신뢰 경계·배포. 모듈 추가·의존 변경 전 |
| `database-schema.md` | 테이블·제약·보관 정책. 마이그레이션 작성 전 |
| `tech-debt.md` | 미룬 것(TD-n)의 담당·기한·닫는 방법. 작업 계획 전·`check-purity`·`arch` 수정 전·S1-6/S2-1 시작 전 |
| `risks.md` | 실제 동작을 봐야 아는 잠재 위협(R-n)과 확인 방법. 배포·운영 설정·CI 워크플로를 고치기 전, 서버 첫 기동 전 |

구현 수준의 설계(저장소 골격, API·WS·이벤트 계약, 인증, 프론트, 시험, CI/CD, 보안, 구현 계획, 콘텐츠)는 `docs/design/` 이고 출발점은 `00-system-overview.md` 다. Phase 1~6(바둑·상거래·풀필먼트·채팅) 영역 설계는 `docs/design/phases/` 이고 `00-platform-evolution.md` 가 정본(서비스 경계·B12·이벤트 계약·ENC 통합표·사용자 결정 목록)이다. 기능 단위 상세(클래스·시퀀스·순서도)는 `docs/design/features/` 이고 `00-feature-catalog.md` 가 색인이다. 보안사고(유출·침해) 대응 런북은 `docs/design/13-incident-response.md` 다.

결정의 근거는 `docs/adr/` 이다.

## 3. 직접 작성 표기 규칙 (저작 구분)

이 저장소는 AI 와 함께 개발한다. **어느 코드를 사용자가 직접 썼는지 항상 구분할 수 있어야 한다.** 이 절은 다른 지침(커밋 공동 저자 표기 등)보다 우선한다.

- **사용자가 직접 작성하거나 수정한 코드는 항상 명시한다.** 명시되지 않은 코드는 AI 가 작성한 것으로 본다.
- **커밋 메시지**: 직접 작성이 들어간 커밋에는 `직접 작성: <파일·함수 요약>` 줄과 `Authorship: H` 트레일러를 넣는다. 사용자가 쓴 것만 담긴 커밋에는 `Co-Authored-By` 줄을 붙이지 않는다. AI 가 쓴 커밋은 `Authorship: A`(AI 작성, 사람이 읽고 수정) 또는 `Authorship: G`(AI 생성, 검토만)로 표기한다.
- **분리 커밋**: 사람이 AI 초안을 고칠 때는 커밋을 둘로 나눈다 — ① AI 초안 커밋 ② 사람 수정 커밋(무엇이 마음에 안 들었고 왜 고쳤는지를 본문에 쓴다). 두 커밋의 diff 가 곧 증거다.
- **코드 블록**: 사용자가 직접 쓴 블록은 소스에서 `// 직접 작성(H): <한 줄 이유>` 로 시작하고 `// 직접 작성 끝` 으로 닫는다(해당 언어의 주석 문법으로). 시험 코드도 같다.
- **AI 가 사용자가 쓴 블록을 수정할 때**: `직접 작성(H)` 표기를 지우지 않고, 바꾼 줄 바로 위에 `// AI 수정: <무엇을 어떻게 바꿨는지, 왜>` 주석을 남긴다(여러 곳을 바꾸면 곳마다 남긴다). 수정 커밋은 `Authorship: A` 로 표기하고 본문에 수정한 H 블록의 파일·함수와 변경 요지를 적는다. 사용자가 그 수정을 확인하면 주석은 유지한다(지우지 않는다) — 이력이 곧 증거다.
- **표기를 조작하지 않는다.** AI 는 사용자가 쓰지 않은 코드를 H 로 표기하지 않고, 사용자가 쓴 코드를 AI 작성으로 표기하지 않는다. 누가 썼는지 불확실하면 커밋·표기 전에 사용자에게 묻는다.
- 편차 로그(`docs/deviation-log.md`)와 추적표(`docs/traceability.md`)의 `발견자`·`코드` 칸도 같은 구분을 쓴다.
