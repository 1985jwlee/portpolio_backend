# 09. CI/CD

워크플로 구성, 브랜치·릴리스 규칙, 이미지 태그, 배포 트리거를 고정한다.
근거: ADR-002(Compose 라이브) · ADR-014(무중단·pull 배포) · ADR-022(GitHub Actions, 네이티브 러너) · [tech-stack.md](../domains/tech-stack.md) §7 · [01](01-repository-structure.md)(`check` 스크립트).

> 다이어그램 해당 여부 — 순서도: PR 검사 파이프라인(§2), 워크플로 호출 구조(§1) / 시퀀스: 릴리스·배포(§6) / 클래스·상속: **해당 없음** — 워크플로는 선언형 YAML 이라 클래스가 없다. 대신 재사용 단위(composite action)의 포함 관계를 §1 순서도로 나타낸다.

---

## 1. 워크플로 구성

| 파일 | 트리거 | 하는 일 | 권한 |
|---|---|---|---|
| `ci.yml` | `pull_request`, `push`(main 제외 브랜치는 PR 로 검사) | 검사 전부(§2). **이미지 푸시 없음** | `contents: read` |
| `build.yml` | `pull_request`, `push` to `main`, 수동 | 이미지 빌드(**현재 amd64 단일**)·스모크·Trivy 스캔 → main 에서만 GHCR 푸시. 원 설계(amd64·arm64 네이티브 + 매니페스트 병합)는 §3-1, 실제 구성은 §3-0 | `contents: read`, `packages: write`(`image` 잡만) |
| `release.yml` | `push` 태그 `v*.*.*` | 이미 빌드된 이미지에 버전 태그를 붙이고 `stable` 이동, GitHub Release 생성. **직전 릴리스 태그 대비 `drizzle/` 마이그레이션이 늘었으면 `stable` 은 옮기지 않고 수동 승격(`workflow_dispatch`)을 기다린다**(§6) | `contents: write`, `packages: write` |
| `schedule.yml` | 주 1회 cron | 의존성 점검(`bun audit`), 베이스 이미지 갱신 확인 | `contents: read`, `issues: write` |

```mermaid
flowchart TB
    subgraph actions["재사용 단위 (.github/actions/)"]
        SETUP["setup-bun<br/>Bun 1.5.0 고정 + 캐시"]
        DKR["docker-build-arch<br/>단일 아키텍처 빌드·푸시(digest)"]
    end
    subgraph wf["워크플로"]
        CI["ci.yml"]
        BLD["build.yml"]
        REL["release.yml"]
        SCH["schedule.yml"]
    end
    CI --> SETUP
    BLD --> SETUP
    BLD --> DKR
    SCH --> SETUP
    REL -.->|"이미지 재빌드 없음<br/>태그만 부착"| BLD
```

공통 규칙:

- **액션은 커밋 SHA 로 고정**한다(태그가 아니라). 갱신은 Dependabot 이 PR 로 제안(10 §6).
- `permissions` 는 워크플로 최상단에서 `contents: read` 로 시작하고, 필요한 잡만 올린다.
- `concurrency`: PR 검사는 같은 PR 의 이전 실행을 취소(`cancel-in-progress: true`), `build.yml` 은 **취소하지 않고 대기**(이미지 일관성).
- 저장소는 **공개**다(arm 러너 무료, A-003). 비밀을 쓰는 외부 서비스가 없으므로 CI 는 `GITHUB_TOKEN` 만 쓴다. 포크 PR 에는 비밀이 주어지지 않는다.
- 설치는 항상 `bun install --frozen-lockfile`.

## 2. PR 검사 (`ci.yml`)

```mermaid
flowchart TD
    T["pull_request"] --> I["install<br/>frozen-lockfile · 캐시"]
    I --> L["lint<br/>biome check"]
    I --> TC["typecheck<br/>tsc -b --noEmit"]
    I --> AR["arch<br/>bun scripts/arch.ts (dependency-cruiser · check-cqrs · check-purity)"]
    I --> GS["gen:schema --check<br/>protocol 스키마 최신"]
    L & TC & AR & GS --> U["unit test<br/>bun test"]
    U --> INT["integration test<br/>postgres 서비스 컨테이너"]
    INT --> MIG["migration reproduce<br/>빈 DB 에 처음부터 적용 (G10)"]
    I --> AUD["dependency audit<br/>bun audit"]
    I --> SS["secret-scan<br/>(gitleaks 8.30.1)"]
    I --> WB["web build<br/>next build standalone"]
    I --> CFG["설정 검사<br/>nginx -t · promtool · 대시보드 lint<br/>compose config · shellcheck · 매니페스트 검증"]
    MIG & WB & AUD & CFG & SS --> DB["docker build smoke<br/>push 없이 server·web 이미지 빌드"]
    DB --> OK["필수 상태 검사 통과 → 머지 가능"]
```

| 잡 | 내용 | 실패 시 |
|---|---|---|
| `lint` · `typecheck` · `arch` | [01](01-repository-structure.md) §5·§6 과 같은 명령 | 머지 불가 |
| `gen:schema --check` | 커밋된 JSON Schema 가 `@pf/protocol` 정의와 다르면 실패(다름·없음·남음을 목록으로 출력). 잡 id 는 `gen-schema` | 재생성 후 커밋 |
| `classification` | `bun run check:classification` — 모듈 스키마의 모든 컬럼에 보호 등급이 있는지 대조(AC-024). 대상 모듈이 0개면 "검사 대상 0" 으로 통과 | 머지 불가 |
| `roles` | `bun run check:roles` — 모듈의 모든 Drizzle 표가 `packages/db/roles.json` 의 `tables` 에 있는지 대조(TD-8 8-4). 대상 모듈이 0개면 "검사 대상 0" 으로 통과 | 머지 불가 |
| `trace` | `bun run check:trace` — 추적표·명세 AC 집합 일치, `검증` 행의 시험 존재, 시험 이름이 가리키는 AC 존재(AC-032). 소스 문자열 판정이라 시험을 돌리지 않는다 | 머지 불가 |
| `contract` | `bun run check:contract-version`(계약 패키지의 내용이 바뀌었는데 버전이 오르지 않았거나 lock 을 갱신하지 않았으면 실패 — 기준선은 패키지의 `contract.lock.json` 이라 git 이력이 필요 없다) + `bun run check:isolated`(모듈이 선언한 `@pf/*` 의존만으로 타입체크·번들되는지 — 번들만으로는 `import type` 의존 누락을 못 본다, G11 기준 4). ADR-052 결정 3·5, S1-18 | 머지 불가 |
| `unit` | `bun test` (DB 없음, L2) | |
| `integration` | PostgreSQL 18 서비스 컨테이너로 `test:integration` (outbox/inbox 동시성, 08) | |
| `migration reproduce` | 빈 DB 에서 마이그레이션 전부 적용 + 스키마 대조 (G10) | |
| `migration n-1` | **(미구현 — 기존 표를 바꾸는 다음 마이그레이션 때 만든다, TD-17 17-2)** **새 스키마에서 직전 릴리스 이미지 통합 시험**: 직전 릴리스 태그의 `pf-server` 이미지로 핵심 usecase 통합 시험을 돌리되 DB 는 이번 변경의 마이그레이션까지 적용한 상태로 둔다(§4 "한 버전 동안 호환"을 기계로 확인, F16 §순방향 호환). 마이그레이션이 없는 PR 은 건너뛴다 | 머지 불가 |
| `migration additive` | **새 마이그레이션이 "추가만" 하는지** 본다(§4 의 앞으로 호환, TD-17 17-2). merge-base 뒤에 더한 `modules/<m>/migrations/*.sql` 에서 새 스키마·표·유일하지 않은 인덱스, 비워도 되거나 기본값이 있는 새 컬럼, 같은 파일에서 만든 표의 변경만 통과한다. 나머지는 문장 바로 위에 `-- compat: <직전 코드가 새 스키마에서도 도는 이유>`(10자 이상)가 있어야 통과하고, 이유는 로그에 남는다. 규칙 ID `MA-statement`·`MA-alter-existing`·`MA-column`. 로컬 실행 `bun run check:migration-additive [--base <ref>]`. 필수 검사인 `migration-immutable` 잡의 셋째 단계다(2026-12-23). SQL 모양만 보므로 이유가 맞는지는 리뷰가 본다 | 머지 불가 |
| `migration lint` | **(미구현 — 컬럼 삭제·이름 변경·기본값 없는 NOT NULL 은 위 `migration additive` 가 먼저 맡았고, 잠금 위험만 남았다)** 위험 DDL 정적 검사 — 큰 테이블 `NOT NULL` 추가·기본값 없는 컬럼 추가·컬럼 삭제/이름 변경·`CONCURRENTLY` 없는 인덱스 등을 거부. 도구는 `squawk` 등을 **후보**로 두며 도입 시 Postgres 18 구문 지원을 확인한다(**도구명 미검증**). 의도된 예외는 PR 에 이유를 적는다 | 머지 불가 |
| `migration immutable` | **적용된 마이그레이션이 바뀌지 않았는지** 확인한다(tech-stack §11.1 운영 규칙 ③·④; Drizzle 은 적용된 파일의 해시를 검사하지 않아 고쳐도 오류 없이 무시된다 — 스파이크 G10 관찰 8). ① 기준 브랜치(main)와의 merge-base 대비 `modules/<m>/migrations/*.sql` 은 **추가만** 허용하고 수정·삭제·이름 변경이 있으면 실패(`git diff --name-status --no-renames`). ② `modules/<m>/migrations/meta/_journal.json` 의 `when` 이 항목 순서대로 증가하고, 새 항목이 기준 브랜치의 마지막 `when` 보다 크지 않으면 실패(과거 `when` 은 조용히 건너뛰어진다). 이미 적용된 항목의 (idx·tag·when) 이 바뀌어도 실패한다. **로컬 실행: `bun run migration:immutable [--base <ref>]`** — 규칙 ID `MI-sql-modified`·`MI-sql-deleted`·`MI-journal-deleted`·`MI-journal-rewritten`·`MI-journal-order`·`MI-journal-stale`, 출력은 `arch` 와 같은 `<규칙> <경로> (<사유>)` 줄과 요약 한 줄, 종료 0/1(S1-4. CI 잡은 S1-6 에서 배선됨 — 잡 id 는 YAML 키라 공백 대신 하이픈인 `migration-immutable`, `--base origin/<PR 대상 브랜치>`, checkout 은 merge-base 가 나오게 `fetch-depth: 0`, TD-4 H-5). 마이그레이션이 없는 PR 은 건너뛴다. 의도된 예외(아직 어디에도 적용되지 않은 파일을 고치는 경우)는 PR 에 이유를 적는다. **이 잡의 둘째 단계 `bun run check:migration-isolation`**(S1-18, B14 SQL 절) — 모듈 마이그레이션 SQL 이 다른 모듈의 스키마 객체(`<스키마>.<객체>` 한정 이름)를 참조하면 실패한다. 이력은 보지 않지만 이 잡의 PR 한정 조건을 따른다 | 머지 불가 |
| (로컬) pre-commit 훅 | 커밋 전에 같은 스캐너를 돌린다: `.githooks/pre-commit`(`gitleaks git --pre-commit --staged --redact --config .gitleaks.toml`) + `git config core.hooksPath .githooks`. **gitleaks 가 없으면 안내를 stderr 에 내고 통과시킨다** — 저장소가 안내만 하고 강제하지 않는다(CI `secret-scan` 이 최종 방어). 훅은 실행 비트(100755)로 커밋한다. 시험: `scripts/pre-commit-hook.test.ts`(가짜 gitleaks 로 인자·종료 코드 전달) | |
| `audit` | ① `bun audit --audit-level=high --prod` — 높음/치명 취약점이면 실패, 낮음은 경고. ② `bun run check:advisories --allow-unreachable` — 직접 의존과 Bun 에 해당하는 상류 저장소의 공개 권고를 본다(`bun audit` 가 못 보는 것). high 이상이 해당하거나 판정할 수 없으면 종료 1, 조회 거절·설정 오류는 2, 일시 장애는 경고만. PR 과 `main` 푸시에서만 돌고 주기 실행은 없다 | `bun audit` 예외는 이유를 PR 에 기록. 저장소 권고 예외는 `scripts/check-advisories.ts` 의 `IGNORED` 에 ID·근거·하한 버전·만료일을 적는다([TD-22](../domains/tech-debt.md)) |
| `secret-scan` | 저장소 이력·변경분에서 비밀 패턴 검출(도구 `gitleaks` 8.30.1 로컬 확인: 이력 9커밋 누출 0). **도구는 CLI 릴리스 바이너리다** — `gitleaks/gitleaks-action` v2+ 는 조직 소유 저장소에 `GITLEAKS_LICENSE` 를 요구하고 MIT 가 아니라서 쓰지 않는다(Q8). 잡이 `gitleaks_8.30.1_linux_x64.tar.gz` 를 받아 **sha256 을 검증한 뒤** 쓴다(체크섬은 릴리스의 `checksums.txt` 와 GitHub 자산 digest 두 곳이 같다; 버전을 올리면 `ci.yml` 의 `GITLEAKS_VERSION`·`GITLEAKS_SHA256` 을 함께 바꾼다). 범위: PR 은 `origin/<대상 브랜치>..HEAD`(`--log-opts`), push(main) 는 전체 이력, 둘 다 `gitleaks git --config .gitleaks.toml --redact --exit-code 1`(checkout `fetch-depth: 0`). **기본 규칙에 Discord 웹훅이 없어 `.gitleaks.toml` 사용자 규칙(`discord-webhook-url`)이 필요**하다. 허용 목록은 `condition = "AND"` — 경로와 줄 전체 모양을 함께 만족해야 숨긴다(`.env.example` 의 `CHANGE_ME` 자리표시자 줄·`ci.yml` 의 시험 DB 접속 문자열 줄). 작업 트리 `dir` 모드는 `~/.claude/skills/*/references/secrets.md` 예제를 오탐하므로 쓰지 않는다(그 경로는 `.gitignore` 라 `git` 모드에는 들어오지 않아 허용 항목을 두지 않았다). S1-15. 검출 시 머지 불가. **검출 시험**: 합성 비밀(Discord 웹훅·AWS 액세스 키·GitHub PAT 형식)은 저장소에 커밋하지 않고 `scripts/secret-scan/detection.test.ts` 가 임시 `git init` 저장소에 커밋해 `gitleaks git` 을 돌린다 — 종료 1·규칙 ID 3종·`--redact` 로 출력에 비밀 없음·지운 비밀도 이력에서 검출·허용 파일에 얹은 진짜 비밀 검출, 비밀 없는 저장소는 종료 0. 바이너리가 없으면 **실패**하고(건너뛰지 않는다) 그래서 `bunfig.toml` 이 `bun test` 기본 수집에서 빼며 잡이 `bun run test:secret-scan` 으로 직접 돌린다. 정적 시험(`scripts/gitleaks-config.test.ts`: 설정 구조·Discord 정규식·허용 줄)은 바이너리 없이 `unit` 에서 돈다 | 비밀이면 회전이 먼저([13](13-incident-response.md) §6.10) |
| `web build` | Next 빌드가 Bun 에서 성공 (G3 로컬 통과: `bun --bun next build` 약 6초). 종료 코드 143 은 SIGTERM 정상 종료이므로 compose `restart`·CI 가 비정상으로 보지 않게 한다 | |
| `e2e` 도구 | **Playwright 1.64.1**(`bunx playwright install chromium`, 브라우저 약 150MB를 캐시). Bun 에서 동작 확인(G3·도구 실측) | |
| 통합 시험 DB | **CI 는 서비스 컨테이너 `postgres:18` + 잡 환경변수 `TEST_DATABASE_URL` 로 확정**(S1-6, 잡 `integration` — 통합 시험이 URL 하나만 받는다). Testcontainers(G9 로컬 통과)는 CI 러너에서 확인하지 않았고 로컬 대안으로만 둔다: `bun test --parallel` 에서 워커마다 컨테이너를 띄우므로 **래퍼가 컨테이너 1개를 띄우고 `DATABASE_URL` env 로 공유**한다(08 §2). `beforeAll` 타임아웃 60초. 서비스 컨테이너 Postgres + 템플릿 DB 복제도 대안. **`pg_dump` 센티널 시험(AC-018 일부)의 실행 수단**: 잡의 `test:integration` 스텝에 스텝 수준 `env: PF_PG_DUMP: docker exec -i ${{ job.services.postgres.id }} pg_dump` — 러너에 깔린 클라이언트 버전에 기대지 않고 서버와 같은 18 의 `pg_dump` 를 컨테이너 안에서 쓴다(`job` 컨텍스트는 잡 수준 `env` 에서 못 쓴다). 컨테이너 안에서 `127.0.0.1:5432` 는 같은 서버라 `TEST_DATABASE_URL` 이 그대로 통한다 | |
| `config check` | 운영 설정·스크립트 정적 검사: `nginx -t`(공식 nginx 이미지로 설정 검증), `promtool check config/rules`, Grafana 대시보드 JSON 문법 lint, `docker compose config`(각 오버라이드 조합), `shellcheck`(`infra/scripts/*.sh`), k8s 매니페스트 검증(`kubeconform` 등) — **도구명은 모두 미검증**, 도입 시 확인 | 머지 불가 |
| `docker build smoke` | 이미지가 빌드되고 `--help`/설정 검증이 동작 | |

- E2E·재접속·부하 시험은 PR 마다 돌리지 않는다. **main 머지 후 야간/수동** 워크플로(`e2e` 잡)로 분리해 PR 시간을 지킨다(08 에서 범위 확정).
- 필수 상태 검사(branch protection)는 `lint`·`typecheck`·`arch`·`gen:schema`·`unit`·`integration`·`secret-scan`·`migration`(reproduce·n-1·lint)·`web build`·`config check` 로 한다.
- **S1-6 시점에 존재하는 잡**(`.github/workflows/ci.yml`)은 `lint`·`typecheck`·`arch`·`unit`·`integration`·`audit`·`migration-immutable` 일곱이다. S1-9·S1-13·S1-16 이 `gen-schema`(`bun run gen:schema --check`)·`classification`(`bun run check:classification`)·`trace`(`bun run check:trace`)를 더해 열이 됐고, S1-15 가 `secret-scan` 을, S1-18 이 `contract`(`check:contract-version`·`check:isolated`)를 더해 열둘이고, S2-1 선행(TD-8 8-4)이 `roles`(`check:roles`)를 더해 열셋이다. 나머지는 해당 작업(S8-6 등)이 잡을 더할 때 필수 검사에 올린다. 브랜치 보호 설정 자체는 저장소 설정이라 코드 범위 밖이며, 잡 id 가 곧 필수 상태 검사 이름이므로 바꾸면 설정도 함께 고친다.

## 3. 이미지 빌드와 매니페스트 병합 (`build.yml`)

### 3-0. 실제 `build.yml` (2026-12-19 기준 — 최소 공개 사이트판)

이 절의 나머지(3-1)는 멀티 아키텍처·매니페스트 병합을 전제한 **원 설계**이고 구현되지 않았다. 구현된 `.github/workflows/build.yml` 은 다음과 같다. 차이는 [deviation-log](../deviation-log.md) 에 있다.

- **트리거**: `pull_request`, `push`(main), `workflow_dispatch`. 이미지 빌드·스모크·스캔은 모든 트리거에서 돌고, **GHCR 푸시는 main 의 `push`·`workflow_dispatch` 에서만** 한다(브랜치에서 수동 실행해도 푸시하지 않는다). 최상단 권한은 `contents: read` 이고 `packages: write` 는 `image` 잡에만 있다.
- **플랫폼**: `linux/amd64` 단일(`ubuntu-24.04`). arm64 빌드·매니페스트 병합·`release.yml`·`schedule.yml` 은 없다(서버가 amd64 가 아니게 되면 다시 연다 — TD-17 17-7).
- **잡 구성**

| 잡 | 하는 일 | 의존 |
|---|---|---|
| `config-check` | 운영 compose 를 더미 값으로 `config` 해석해 여섯 서비스(`postgres api worker web proxy migrate`)의 `mem_limit`·`pids_limit`·로그 회전(`json-file` 20m×10)을 `jq` 로 검사 · `nginx -t` · 상류 재해석 시험(재생성된 상류의 새 IP 를 proxy 재시작 없이 따라가는지) | 없음 |
| `nginx-scan` | 고정 nginx 이미지(`NGINX_IMAGE`, digest 고정)를 Trivy 로 스캔(높음·치명, 수정판 있는 것) | 없음 |
| `image`(매트릭스 `server`·`web`) | 빌드(`load: true`, 푸시 안 함) → 스모크 → 앱 이미지 Trivy 스캔 → (main 만) GHCR 로그인·푸시 | `needs: [config-check, nginx-scan]`, `if: !cancelled() && config-check 성공` |

- **`nginx-scan` 을 분리한 이유**: nginx CVE 하나가 앱 이미지의 빌드·스모크·스캔을 건너뛰게 하지 않도록 한다. 대신 푸시는 `PUSH_ALLOWED`(`ref` 가 main 이고 이벤트가 push·workflow_dispatch 이고 `nginx-scan` 이 성공했을 때만 참)가 참일 때만 열린다. `nginx-scan` 이 실패·취소되면 `image` 는 돌되 푸시만 막힌다. 진리표는 코드 읽기로 판단한 것이고 CI 첫 실행이 판정한다.
- **스모크**: server 는 설정 없이 세 진입점(`apps/api/src/main.ts`·`apps/worker/src/main.ts`·`scripts/db-migrate.ts`)이 종료 코드 **78**(의존 누락이면 1)이어야 한다. 실패하면 출력 끝 30줄을 찍는다. web 은 컨테이너를 읽기 전용·`cap-drop ALL`·`no-new-privileges` 로 띄워 `/healthz` 200(30초 안), `/` 가 `/ko`·`/en` 으로의 307, `/ko` 응답 CSP 의 nonce, `/ko` 200, 다섯 주소(`/ko`·`/ko/guestbook`·`/en/privacy`·`/ko/no-such`·`/en/v1.0`)의 `<title>`, 점 든 주소 `/en/v1.0` 응답 CSP 의 nonce, `docker stop -t 15` 가 15초 미만·종료 코드 0 또는 143 을 본다.
- **태그·푸시**: 푸시는 검사한 로컬 이미지를 **다시 빌드하지 않고** `sha-<커밋 앞 7자>` 와 `main` 태그만 달아 올린다(`ghcr.io/1985jwlee/pf-server`·`pf-web`). 스모크·스캔 스텝이 실패하면 푸시하지 않는다(상태 함수 없는 `if` 에 암묵적으로 `success()` 가 붙는다). 매트릭스가 갈래별로 따로 푸시하므로 한쪽만 존재하는 SHA 가 생길 수 있다(TD-17 17-6 ②).
- **Trivy**: CLI 릴리스 바이너리를 체크섬 검증 후 설치한다(서드파티 액션 없음, `TRIVY_VERSION`·`TRIVY_SHA256` 워크플로 env). 설치 스텝이 `nginx-scan` 과 `image` 에 복사돼 있다(TD-18 18-5).
- **필수 검사**: 이 잡들은 아직 브랜치 보호 필수 검사에 올라 있지 않다. 잡 id 를 올릴지는 저장소 설정(사람)이다(TD-17 17-6 ③, 런북 4절).

### 3-1. 원 설계 (멀티 아키텍처 — 미구현)

이미지는 **둘**이다(00 §7 "같은 이미지" = 환경 간 동일, 서버 세 엔트리포인트는 이미지 하나).

| 이미지 | 내용 | 실행 방법 |
|---|---|---|
| `ghcr.io/<owner>/pf-server` | api · ws-gateway · worker (모듈 포함) | 컨테이너 명령으로 엔트리 선택: `bun apps/api/src/main.ts` 등 |
| `ghcr.io/<owner>/pf-web` | Next `standalone` | `bun server.js` (G3 실패 시 Node 22 LTS 베이스로 교체) |
| `ghcr.io/<owner>/pf-proxy` | **조건부** — 공식 nginx 이미지에 `realip` 가 없을 때만 직접 빌드 (G7) | |

`<owner>` 는 저장소 소유자로 채운다(미정).

```mermaid
sequenceDiagram
    participant GH as push to main
    participant A as job amd64<br/>ubuntu-24.04
    participant R as job arm64<br/>ubuntu-24.04-arm
    participant REG as GHCR
    participant M as job merge
    GH->>A: 시작
    GH->>R: 시작 (병렬)
    A->>A: docker build --platform linux/amd64
    R->>R: docker build --platform linux/arm64
    A->>REG: push by digest (태그 없음)
    R->>REG: push by digest (태그 없음)
    A-->>M: digest 아티팩트
    R-->>M: digest 아티팩트
    M->>REG: imagetools create → 멀티 아키텍처 매니페스트<br/>태그 sha-<7자>, main
    M->>M: 매니페스트 검사 (두 플랫폼 존재)
```

- 각 아키텍처를 **네이티브 러너**에서 빌드한다(에뮬레이션 안 함). 러너 라벨은 구현 시점에 확인한다(**미확인**: 공개 저장소 arm 러너 라벨 이름).
- 빌드는 레이어 캐시(GitHub Actions 캐시 또는 레지스트리 캐시)를 쓴다. 의존성 레이어를 소스보다 앞에 둔다.
- 푸시 전에 `pf-server` 로 설정 검증 명령(`--check-config`)을 컨테이너에서 실행해 기동 가능성을 확인한다.

## 4. 브랜치·커밋·릴리스 규칙

| 항목 | 규칙 |
|---|---|
| 모델 | **trunk-based**: `main` 이 항상 배포 가능. 단명 브랜치 → PR → **squash merge** |
| 브랜치 이름 | `feat/<짧은-설명>`, `fix/…`, `docs/…`, `chore/…`, `spike/g<번호>-…`(관문 시험) |
| `main` 보호 | 직접 푸시 금지, 필수 상태 검사(§2), 선형 이력 |
| 커밋 메시지 | 한국어 서술형 한 줄 제목(무엇을·왜), 본문은 선택. 기존 이력의 스타일을 따른다 |
| 버전 | SemVer 태그 `vMAJOR.MINOR.PATCH`. **M1 완료 전은 `v0.x`**, M1 DoD 통과 시 `v0.1.0` 이후 마일스톤마다 마이너 증가 |
| 릴리스 단위 | 태그 = 라이브에 올릴 후보. 태그는 `main` 의 커밋에만 붙인다. **릴리스 태그 빌드는 `CONTENT_STRICT=1 bun run content:check` 를 통과해야 한다**(공개 변수가 비어 있으면 실패, 12 §1.1) |
| DB 마이그레이션 | 앞으로 호환(forward-only) — 새 버전 코드는 이전 스키마에서, 이전 코드는 새 스키마에서 **한 버전 동안** 동작해야 한다(롤백 가능성, ADR-014). 컬럼 삭제·이름 변경은 두 릴리스에 걸쳐. CI 의 `migration additive`(§2)가 새 파일을 검사한다 |
| 핫픽스 | `fix/` → PR → main → 새 PATCH 태그. 릴리스 브랜치는 만들지 않는다 |

## 5. 이미지 태그 규칙

| 태그 | 부여 시점 | 용도 | 변하는가 |
|---|---|---|---|
| `sha-<7자>` | main 빌드마다 | 추적·롤백 기준 | 불변 |
| `main` | main 빌드마다 | 최신 빌드 | 이동 |
| `vX.Y.Z` | 릴리스 태그 | 릴리스 불변 참조 | 불변 |
| `X.Y` | 릴리스 태그 | 마이너 계열 최신 | 이동 |
| `stable` | 릴리스 후 승격 — **마이그레이션이 없는 릴리스는 자동, 마이그레이션을 포함한 릴리스는 수동**(GitHub 토큰이 탈취돼도 DB 를 바꾸는 코드가 5분 안에 라이브에 닿지 않게 하고, 승격 전에 백업 최신성을 사람이 본다) | **라이브 호스트가 따라가는 태그** | 이동 |

- 라이브 compose 는 `stable` 이 아니라 **다이제스트로 고정한 값을 배포 스크립트가 기록**한다(어느 다이제스트가 떠 있는지 항상 알 수 있고 롤백 대상이 명확하다).
- `latest` 태그는 쓰지 않는다.

## 6. 릴리스와 pull 배포

push 배포(CI 가 호스트로 접속)는 집 PC 가 외부 접속을 받아야 하므로 쓰지 않는다(ADR-014). **호스트가 가져간다.**

```mermaid
sequenceDiagram
    actor Dev as 개발자
    participant GH as GitHub
    participant REG as GHCR
    participant H as 호스트(pull-deploy)
    participant C as compose 서비스
    Dev->>GH: PR 머지 → main
    GH->>REG: build.yml: sha-xxxx, main 푸시
    Dev->>GH: git tag vX.Y.Z (검증 후)
    GH->>REG: release.yml: vX.Y.Z · X.Y 부착, stable 이동
    loop 호스트 주기 확인 (제안: 5분)
        H->>REG: stable 다이제스트 조회
        alt 현재와 다름
            H->>H: 현재 다이제스트를 롤백 기록으로 저장
            H->>REG: 새 이미지 pull
            H->>C: 마이그레이션 직전 pg_dump (새 마이그레이션이 있을 때만, age 스트리밍)
            H->>C: 마이그레이션 실행 (일회성 컨테이너)
            H->>C: worker → api → ws-gateway → web 순 교체
            C-->>H: 헬스 통과? (worker 는 /healthz, 나머지는 /readyz)
            alt 통과
                H->>H: 새 다이제스트를 현재로 기록
            else 실패
                H->>C: 직전 다이제스트로 되돌림
                H->>H: 실패 기록 (지표 갱신)
            end
        end
    end
```

| 항목 | 내용 | 상태 |
|---|---|---|
| 확인 주기 | 5분 간격 폴링 — **systemd 타이머 `pf-pull-deploy.timer`**(`infra/systemd/`, F17 §16.1.1)로 확정. 매 실행마다 `status/pull_deploy/last_run.json` 을 쓴다(변경 없음도 `ok=true`) | 확정(2026-11-04). 웹훅은 집 PC 가 수신해야 하므로 제외 |
| 교체 순서 | worker(소비자) → api → ws-gateway → web. ws-gateway 교체 시 단절이 생기며 클라이언트가 재접속·복구 (ADR-014: Compose 는 "짧은 단절 후 복구") | 확정(ADR-014) |
| 마이그레이션 | 교체 전 일회성 컨테이너로 `db:migrate`(**`pf_migrator` 역할로만** 실행, 상주 서비스의 역할은 DDL 불가, 10 §5.1). 실패하면 교체하지 않는다. **새 마이그레이션이 있으면 직전에 `pg_dump -Fc \| age` 로 전체 DB(감사 로그 포함)를 시스템 디스크가 아닌 백업 디스크의 `pre-migrate/` 에 뜨고(최근 3개 유지, 평문 비기록), 덤프가 실패하면 마이그레이션하지 않는다**(앞으로 호환이라 롤백이 스키마를 되돌리지 못하므로 데이터 손상 시 복원 지점이 된다) | 제안(2026-11-05 아키텍처 검토 반영). **수동 배포용으로 직전 백업 부분만 구현(2026-12-23)**: `infra/scripts/migrate-with-backup.sh`. 새 마이그레이션이 없어도 백업하고, 오래된 파일은 지우지 않으며, `pf_backup_ro` 역할이 아직 없어 `postgres` 로 덤프한다 |
| 시계 정지(`clock_freeze`) | 바둑 대국 시계·에스크로 기한이 재배포 중에도 흐르지 않게, **교체 직전에 정비 구간 시작을 기록하고(`clock_freeze` 시작) 헬스 게이트 통과 후 종료를 기록**한다. 종료 시점에 api 가 진행 중 대국의 `deadline_at`·`turn_started_at` 을 정지 구간만큼 이동한다(P0 §10.1, F17 §15). 스크립트가 중간에 죽어 종료가 기록되지 않으면 worker 가 단절 구간을 감지해 같은 보정을 한다 | 제안(Phase 1 착수 시 구현) |
| 헬스 게이트 | 서비스별 헬스 통과 후 다음 서비스 — **worker 는 `/healthz`**(readyz 없음, F17 §5.1), api·ws-gateway·web 은 `/readyz` | 확정 |
| 상태 기록 | 결과를 `status/pull_deploy/last_run.json` `{job, started_at, finished_at, ok, detail, version, last_success_at}` 로 남기고 worker 가 `pf_ops_*` 지표로 노출, 실패(`ok=false`)는 `DeployFailed` 경보(F17 §16.2·§17) | 확정 |
| 롤백 | 직전 다이제스트로 되돌림. 마이그레이션은 되돌리지 않는다(앞으로 호환 규칙으로 흡수, §4) | 확정 |
| 이미지 검증 | 교체 전에 다이제스트가 릴리스 서명(cosign 후보)과 일치하는지 검증하고 실패하면 교체하지 않는다. 격리 계층·토큰 탈취 시 5분 내 코드 실행 위험은 10 §5 | 제안(도구 후보, 미검증) |
| 스크립트 위치 | `infra/scripts/pull-deploy.sh` (구현 시 작성) | 미작성 |

## 7. 시험 환경과 관문

| 단계 | CI 에서 하는 일 |
|---|---|
| G3 지속 확인 | `web build` 가 Bun 으로 성공하는지 매 PR |
| G10 | `migration reproduce` 잡 |
| G2·G14·G8 | CI 가 아니라 **로컬/수동 스파이크**(`spike/g…` 브랜치). 결과는 ADR-022 에 기록 |
| 야간 `e2e` | main 의 최신 이미지로 compose 를 띄워 재접속·동시성 시험(08) |

## 8. 미결

| 항목 | 결정 시점 |
|---|---|
| GHCR 소유자 이름, 공개 저장소 arm 러너 라벨 | 저장소 공개 시 |
| `bun audit` 실패 기준(`--audit-level=high --prod` 제안) 확정 | 구현 단계 0 |
| 배포 확인 주기(5분 제안). `stable` 승격은 마이그레이션 포함 릴리스만 수동으로 제안(§5) — 그 외 자동 여부 | 첫 라이브 배포 전 |
| `migration lint` 도구(`squawk` 등 후보)의 PG18 지원, `migration n-1` 잡의 직전 이미지 취득 방식 | 구현 단계 0 |
| `pf-proxy` 이미지 필요 여부 | 관문 G7 |
| 야간 `e2e` 범위 | [08](08-test-strategy.md) 확정 후 |
