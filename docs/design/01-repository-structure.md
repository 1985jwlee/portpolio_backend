# 01. 저장소 골격

[00](00-system-overview.md) 의 이름·기반 클래스·오류 체계를 전제로, **파일을 어디에 만들고 무엇을 어떻게 부르는지**를 고정한다.
근거: ADR-001(모듈러 모놀리스) · ADR-019(계층) · ADR-022(스택, 도구) · [tech-stack.md](../domains/tech-stack.md).

> 다이어그램 해당 여부 — 시퀀스: 부팅·설정 검증(§7.2) / 순서도: 설정 검증, 검사 파이프라인 / 클래스: 설정 로더(§7.1) / 상속 구조: 앱별 설정 계층(§7.1).

---

## 1. 디렉토리 트리

```
portpolio_backend/
├─ apps/                         # 엔트리포인트 (조립만 한다, 규칙 없음)
│  ├─ api/
│  │  └─ src/{main.ts, routes/, compose/, error-to-response.ts}
│  ├─ ws-gateway/
│  │  └─ src/{main.ts, sockets/, compose/}
│  ├─ worker/
│  │  └─ src/{main.ts, jobs/, compose/, cli/}      # cli: rebuild, dead-requeue
│  └─ web/                       # Next.js (App Router)
│     ├─ src/{app/[locale]/…, components/, lib/, messages/{ko,en}.json, proxy.ts}
│     └─ content/                # MDX·프로필 데이터·다이어그램 소스 (12)
├─ modules/                      # 도메인 모듈 (공개 API 는 index.ts 하나)
│  ├─ identity/
│  ├─ guestbook/
│  ├─ events/
│  ├─ realtime/
│  └─ observability/
├─ packages/                     # 공용 라이브러리 (모듈에 의존하지 않는다)
│  ├─ kernel/                    # 기반 클래스·오류·Result (00 §4) + ports/ (RateLimiter·PresenceCounter·KeyValueCache·EventTransport, ADR-024 · FieldCipher, ADR-026 · AuditWriter, ADR-027)
│  ├─ protocol/                  # REST·WS·이벤트 스키마와 상수 (TypeBox 정의 + JSON Schema 내보내기)
│  ├─ db/                        # 풀·트랜잭션·**마이그레이션 실행기**(모듈 폴더 목록을 받아 적용; 표 정의·마이그레이션 파일은 모듈 소유, ADR-052 결정 7)
│  ├─ infra/                     # 보조 포트 구현: memory/ postgres/ (redis/ 는 도입 시, ADR-024)
│  ├─ config/                    # 환경변수 스키마·로더 (process.env 를 읽는 유일한 곳)
│  └─ testkit/                   # 시험 지원: FakeClock·FakeIdGenerator·TestDb·WorkerHarness·FaultInjector (08)
├─ infra/
│  ├─ compose/                   # compose.yaml, compose.dev.yaml, compose.live.yaml (02)
│  ├─ docker/                    # Dockerfile.server, Dockerfile.web, (조건부) Dockerfile.proxy — 구현됨: server·web 둘
│  ├─ nginx/                     # nginx.conf, conf.d/, 정적 폴백 페이지 (G7) — 구현됨: nginx.conf + conf.d/pf.conf 한 파일(폴백 페이지 없음)
│  ├─ k8s/                       # k3d 검증 매니페스트 (Gateway API, Deployment …)
│  ├─ prometheus/  grafana/      # 설정·대시보드 프로비저닝 (grafana/provisioning/alerting/: 연락처·정책·규칙, F17 §16.3)
│  ├─ systemd/                   # pf-archive-logs · pf-backup · pf-pull-deploy 의 .service/.timer (F17 §16.1.1)
│  └─ scripts/                   # pull-deploy.sh, backup.sh, archive-logs.sh, logq.sh 등 (09, 02, ADR-027)
├─ scripts/                      # TypeScript(Bun) 저장소 도구: arch.ts(경계 검사 실행기), check-purity.ts, check-cqrs.ts, gen-schema.ts, seed.ts, live-check.ts(공개 주소 확인), dev-proxy.ts(로컬 같은 출처 proxy), screenshots.ts(소개용 스크린샷), verify-local.ts + verify-local/(로컬 실기 검증), ops-log/(운영 로그 이슈화) · fixtures/arch/(경계 검사 픽스처 — 린트·타입·경계 검사에서 제외)
├─ test/                         # 교차 시험: chaos/(동시성·장애), e2e/, load/ (k6) (08 §11). 재접속 시험은 apps/ws-gateway/test/
├─ docs/  specs/                 # 문서
├─ .dependency-cruiser.cjs  biome.json  tsconfig.base.json  tsconfig.json
├─ bunfig.toml  bun.lock  package.json  .env.example  .gitignore
└─ README.md  CLAUDE.md
```

### 1.1 모듈 내부 (모든 모듈 동일, ADR-019)

```
modules/guestbook/
├─ package.json                  # name: @pf/guestbook, exports 아래 참고
└─ src/
   ├─ domain/                    # entry.ts, reaction.ts, entry-body.ts, events.ts …  (순수)
   ├─ service/                   # entry-policy.ts, reaction-rules.ts                 (순수)
   ├─ port/                      # entry-repository.ts(쓰기), entry-view-repository.ts(읽기), …
   ├─ usecase/
   │  ├─ command/                # post-entry.ts, edit-entry.ts, hide-entry.ts …     (파일 1개 = 명령 1개)
   │  ├─ query/                  # list-entries.ts, list-reports.ts …
   │  └─ event/                  # guestbook-projector.ts                              (inbox 소비자)
   ├─ adapter/
   │  └─ postgres/               # *-repository.ts 구현(Drizzle 빌더), schema.ts (표 정의), raw/ (손으로 쓴 SQL — ADR-025)
   └─ index.ts                   # 공개 API: usecase 팩토리·타입만 내보낸다
```

- **`exports` 필드는 두 개뿐이다**: `"."` → `src/index.ts`, `"./schema"` → `src/adapter/postgres/schema.ts`. 깊은 경로 임포트는 패키지 해석 단계에서 막힌다(§5 규칙으로 이중 방어). 예외로 `@pf/db` 는 `"./columns"` → `src/columns.ts` 를 하나 더 내보낸다 — 모듈 `schema.ts` 가 drizzle-kit(Node)으로 읽혀야 해서 `bun-sql` 드라이버를 끌어오는 인덱스를 피해 `drizzle-orm/pg-core` 에만 의존하는 열 형식(`jsonbObject`)을 따로 둔 것이다(TD-10 10-12). 이 예외를 `arch` 는 판정하지 않는다(B4 는 `modules/*/src/` 를 향한 간선만 본다) — 스키마가 `@pf/db` 인덱스로 되돌아가는 것은 `packages/db/test/columns-entry.test.ts` 가 막는다.
- `./schema` 는 **`packages/db`(drizzle-kit 집계용)와 그 모듈 자신만** 쓴다. 쓰기/읽기 표 정의는 모듈이 소유한다(DB 정본은 Drizzle 스키마. **마이그레이션은 `modules/<m>/migrations/`, 설정은 `modules/<m>/drizzle.config.ts`, 이력 표는 `pf_migrations.<모듈>`** — ADR-052 결정 7, G10b 개발 PC 통과).
- 조립(`compose/`)만 어댑터를 임포트해 usecase 에 포트 구현을 꽂는다.

## 2. 패키지와 의존 방향

```mermaid
flowchart TB
    subgraph apps
        API["@pf/api"]
        WSG["@pf/ws-gateway"]
        WRK["@pf/worker"]
        WEB["@pf/web"]
    end
    subgraph modules
        ID["@pf/identity"]
        GB["@pf/guestbook"]
        EV["@pf/events"]
        RT["@pf/realtime"]
        OB["@pf/observability"]
    end
    subgraph packages
        KN["@pf/kernel"]
        PR["@pf/protocol"]
        DBP["@pf/db"]
        CFG["@pf/config"]
    end
    API --> ID & GB & EV & RT & OB
    WSG --> ID & GB & EV & RT & OB
    WRK --> ID & GB & EV & RT & OB
    WEB --> PR
    GB --> EV
    RT --> GB
    RT --> EV
    ID & GB & EV & RT --> KN & PR & DBP & CFG
    OB --> CFG
    DBP -.->|"./schema 만"| ID & GB & EV & RT
    PR --> KN
    DBP --> KN
    CFG --> KN
```

- `@pf/web` 은 **`@pf/protocol` 만** 임포트한다(서버 코드가 번들에 섞이지 않게).
  - [ADR-055](../adr/ADR-055-bff-eden-treaty.md)(2026-12-25 구현)가 이를 넓혔다: `@pf/api` 는 type-only, `@pf/config` 는 `apps/web/src/server/` 와 시험에서만 허용한다. 규칙은 §5 의 B8.
- 점선은 drizzle-kit 집계 전용 예외다.
- `GB → EV` 는 `events` 공개 포트(outbox 기록)로만 연결된다(architecture.md §4 모듈 지도).
- 다른 워크스페이스 패키지를 임포트하는 단위는 자기 `package.json` 의 `dependencies` 에 `"@pf/<이름>": "workspace:*"` 를 선언한다. 선언이 없으면 isolated 링커가 링크를 만들지 않아 `tsc`(TS2307)·`bun test`·`bun run arch`(`unresolvable`)가 실패한다 — 이것이 ADR-052 결정 5("적어 둔 의존만으로 타입검사")를 지켜 준다(TD-7 7-3).

## 3. 패키지 이름·네이밍

| 대상 | 규칙 | 예 |
|---|---|---|
| 워크스페이스 패키지 | `@pf/<디렉토리명>` | `@pf/guestbook`, `@pf/ws-gateway` |
| 파일 | `kebab-case.ts` (React 컴포넌트는 `kebab-case.tsx`) | `post-entry.ts`, `entry-card.tsx` |
| 클래스·타입·인터페이스 | `PascalCase`, 인터페이스에 `I` 접두 금지 | `EntryRepository` |
| 함수·변수 | `camelCase`, 불리언은 `is/has/can` | `isHidden` |
| 상수 | `UPPER_SNAKE_CASE` (모듈 최상위 불변값) | `ENTRY_BODY_MAX_CHARS` |
| usecase | `<동사><명사>` 파일 1개, 클래스명 `PostEntryHandler`, 입력 `PostEntryCommand` / 조회 `ListEntriesQuery` | `post-entry.ts` |
| 포트 | 쓰기 `XxxRepository`, 읽기 `XxxViewRepository`, 부수효과 `OutboxWriter`·`Clock` | |
| 어댑터 | `Pg` 접두 + 포트명 | `PgEntryRepository` |
| 이벤트 | 클래스 `EntryPosted`, 전송 이름 `entry.posted` (00 §5) | |
| DB | 스키마 `<module>` / `<module>_read`, 표·열 `snake_case`, 단수 표 이름 | `guestbook.entry` |
| 환경변수 | `UPPER_SNAKE_CASE`, 접두로 소유 앱 표시 (`API_`, `WS_`, `WORKER_`, `WEB_`) | `WS_SEND_QUEUE_MAX` |
| 브랜치·커밋 | [09](09-ci-cd.md) | |

## 4. tsconfig 계층

```
tsconfig.base.json            # 엄격 옵션 전부. 모든 패키지가 extends
├─ packages/*/tsconfig.json   # extends base, types: ["bun"](시험이 bun:test 를 임포트), include: src, test (golden JSON 은 packages/protocol/golden)
├─ modules/*/tsconfig.json    # extends base, include: src, test
├─ apps/*/tsconfig.json       # include: src, test (test/ 도 tsc -b·dependency-cruiser 검사 대상)
├─ apps/api|ws-gateway|worker/tsconfig.json   # extends base, types: ["bun"]
├─ apps/web/tsconfig.json     # extends base, lib: DOM·ESNext, jsx: preserve, Next 플러그인
└─ scripts/tsconfig.json      # extends base, types: ["bun"], include: **/*.ts, exclude: fixtures/** (저장소 도구·저장소 시험. fixtures/ 는 의도적 위반 픽스처)
tsconfig.json                 # 루트: files: [], references 로 위 전부 나열 (tsc -b 용)
```

단위 tsconfig 사이에는 `references` 를 두지 않는다 — `tsc -b --noEmit` 에서 TS6310 으로 실패한다. 루트 `tsconfig.json` 의 `references` 로만 잇는다. 빈 디렉토리에는 단위 tsconfig 를 두지 않는다 — 내용 없는 단위는 TS18003, 참조 0 개인 루트는 TS18002 로 종료 1 이다(편차 DV-001).

`tsconfig.base.json` 핵심 옵션(typescript-strict 규약과 같다):

| 옵션 | 값 | 이유 |
|---|---|---|
| `strict` | true | |
| `noUncheckedIndexedAccess` | true | 배열·맵 접근의 `undefined` 처리 강제 |
| `exactOptionalPropertyTypes` | true | `undefined` 와 "없음"의 구분 |
| `noImplicitOverride` | true | 상속 구조(00 §4)의 오버라이드 명시 |
| `verbatimModuleSyntax` | true | 타입 임포트 분리 |
| `moduleResolution` | `bundler` | Bun·Next 공통 |
| `target` / `module` | `ESNext` / `Preserve` | Bun 권장(https://bun.com/docs/typescript-6) |
| `lib` | `["ESNext"]` | Bun 권장(https://bun.com/docs/typescript-6) |
| `moduleDetection` | `force` | Bun 권장(https://bun.com/docs/typescript-6) |
| `allowImportingTsExtensions` | true | Bun 권장(https://bun.com/docs/typescript-6) |
| `skipLibCheck` | true | Bun 권장(https://bun.com/docs/typescript-6) |
| `noFallthroughCasesInSwitch` | true | Bun 권장(https://bun.com/docs/typescript-6) |
| `isolatedModules` | true | |
| `noEmit` | true | 실행은 Bun 이 직접 TS 를 읽는다. `tsc` 는 검사 전용 |
| `paths` | 사용하지 않는다 | 워크스페이스 해석에 맡긴다(별칭이 경계 검사를 흐리지 않게) |

## 5. 경계 검사 규칙 (dependency-cruiser)

규칙은 수단이 셋이다 — 그래프 규칙은 `.dependency-cruiser.cjs`(구문 분석은 swc, [tech-stack §9](../domains/tech-stack.md)), B3 는 `scripts/check-cqrs.ts`, 시간·난수·환경·쓰기 규칙은 `scripts/check-purity.ts`(소스를 swc 로 파싱해 AST 노드를 판정한다). B5(패키지 순환)와 비공허성 가드는 셋을 하나로 돌리는 실행기 `scripts/arch.ts` 가 맡는다(`bun run arch`). **위반 = CI 실패**(ADR-001). Biome 는 임포트하는 쪽을 구분하지 못하므로 이 도구가 담당한다.

| ID | 규칙 | 금지 대상 |
|---|---|---|
| **B1** 계층 방향 | `domain` ↛ `service`·`usecase`·`port`·`adapter` / `service` ↛ `usecase`·`adapter` / `port` ↛ `usecase`·`adapter` / `usecase` ↛ `adapter` | 역방향·건너뛰기 임포트 |
| **B2** 순수성 | `domain`·`service` ↛ `node:*`, `bun`, `@pf/db`, `postgres` 계열 드라이버, 네트워크·파일 모듈 | I/O 의존 |
| **B3** CQRS | 포트의 종류(쓰기/읽기)를 **파일명이 아니라 그 포트를 구현하는 어댑터가 건드리는 스키마 객체**로 정한다. 쓰기 스키마(`<m>`) 표를 쓰는 포트는 쓰기 포트, 읽기 스키마(`<m>_read`) 표만 읽는 포트는 읽기 포트이며 `modules/<m>/port-kinds.json`(포트 → kind·표)에 선언하고 `scripts/check-cqrs.ts` 가 어댑터의 `schema.ts` 임포트로 선언을 검증한다. 그 포트를 구현하는 어댑터는 포트 항목의 `adapters` 로 선언하고, `schema.ts` 표를 임포트하는 어댑터는 반드시 어느 포트의 `adapters` 에 있어야 하며, `none` 포트의 어댑터는 표를 임포트할 수 없다. `usecase/command/**` ↛ 읽기 포트 / `usecase/query/**` ↛ 쓰기 포트·`OutboxWriter`. 단 `modules/cqrs-exceptions.json`(P0 §2.4 X1~X5)에 등재된 (usecase 또는 포트, 표) 쌍은 허용. DB 역할의 GRANT 가 같은 경계를 한 번 더 강제한다(`api_rw` 는 `*_read` 에 INSERT/UPDATE/DELETE 불가, ADR-026) | 명령·조회 혼합 (00 §4.2) |
| **B4** 모듈 공개 API | 모듈 밖에서는 `@pf/<m>` (`index`)만 임포트. `@pf/<m>/schema` 는 `packages/db` 와 자기 자신만. **(ADR-052 이후) 다른 모듈·엔트리포인트의 비조립 코드는 `@pf/<m>-contract` 만 임포트하고 구현 `@pf/<m>` 은 `apps/*/src/compose/**` 에서만** | 내부 경로·상대 경로로 타 모듈 침범 |
| **B5** 순환 금지 | 모듈·패키지 단위 순환 | `GB → ID → GB` 같은 순환 |
| **B6** 조립 위치 | `adapter/**` 임포트는 `apps/*/src/compose/**` 와 같은 모듈의 `adapter` 안에서만 | usecase 가 어댑터를 직접 앎 |
| **B7** 패키지 방향 | `packages/*` ↛ `modules/*`·`apps/*` / `modules/*` ↛ `apps/*` / `kernel` 은 아무것도 임포트 안 함 | 상향 의존 |
| **B8** 웹 격리 | 규칙 넷: ① `apps/web` 은 `modules`·`packages` 중 `protocol`·`config` 만 ② `config` 는 `src/server/`·`test/` 만 ③ `apps/api` 는 타입으로만 ④ `src/server/` 는 자신과 `src/app/api/` 만 가져온다 | 서버 코드 번들 유입 |
| **B9** 환경 접근 | `process.env`·`Bun.env` 참조는 `packages/config` 에서만 | 설정 우회 (규칙은 `scripts/check-purity.ts` 의 AST 검사로 보강) |
| **B11** 쓰기는 트랜잭션 | `.insert(`·`.update(`·`.delete(`·쓰기 `execute` 는 `UnitOfWork` 가 주는 `TxContext` 에서만. `ReadDb`/풀 핸들에는 쓰기 메서드가 없다. `check-purity` 가 `adapter/postgres` 밖 사용을 문자열로 검출 | 자동 커밋 쓰기 (ADR-025) |
| **B13** 모듈 계약 패키지 (ADR-052) | 모듈 간·엔트리포인트 비조립 코드는 `@pf/<m>-contract`(이벤트 스키마·DTO·공개 포트·오류 코드)만 의존. 계약 패키지는 `@pf/kernel` 외 아무것도 임포트하지 않는다. 계약 변경은 `package.json` 버전 상승을 동반한다(골든 JSON 비교 CI) | 구현 임포트, 버전 없는 계약 변경 |
| **B14** 마이그레이션 격리 (ADR-052) | `modules/<m>/migrations` 의 SQL 은 다른 모듈의 스키마 객체(표·함수·트리거)를 참조하지 않는다. 모듈은 `identity` 를 호출하지 않고 엔트리포인트가 푼 `ActorContext` 를 받는다 | 타 모듈 스키마 참조, 모듈의 identity 직접 호출 |
| **B10** 보조 포트 구현 격리 | `@pf/infra` 는 `apps/*/src/compose/**` 에서만 임포트. `domain`·`service`·`usecase` ↛ `@pf/infra` | usecase 가 Redis·메모리 구현에 결합 (ADR-024) |

**규칙 정본 — 어느 수단이 무엇을 잡는가 (S1-5)**. 위반 보고는 아래 위반 ID 로 시작하므로 빨강을 본 사람이 위 표의 이유 열로 곧장 온다. 시험 픽스처는 `scripts/fixtures/arch/{violating,passing,empty}` 이고, 규칙마다 위반 트리에서 그 ID 가·통과 트리에서 무위반이·빈 트리에서 0건 가드가 `bun test` 로 확인된다(`scripts/arch.test.ts`).

| ID | 수단 · 위반 ID | S1-5 범위 |
|---|---|---|
| B1 | dependency-cruiser · `B1-domain`·`B1-service`·`B1-port`·`B1-usecase` | 구현 |
| B2 | dependency-cruiser · `B2-core`(내장 모듈 전부)·`B2-io-package`(`packages/db`·`postgres`·`pg`) / `check-purity` · `B2-time-random` | 구현. 드라이버 절은 고정 픽스처 없음 — 드라이버가 설치되면 해석 결과가 바뀐다(첫 사용 S1-4 가 `bun run arch` 로 본다). `check-purity` 절은 AST 노드로 판정한다 — `Date.now`·`Math.random`·`crypto.randomUUID`·`crypto.getRandomValues`·`performance.now`·`Bun.nanoseconds`·`Temporal.Now`(아래 `instant()` 등 전부) 의 멤버 접근(`?.`·`["…"]`·`globalThis.` 경유 포함)과 인자 없는 `new Date`(괄호 생략 포함)·`Date()`. **한계**: 별칭(`const d = Date`)·구조분해(`{ now } = Date`)·다른 객체의 같은 이름 속성(`x.Date.now`)은 스코프·값 추적이 없어 못 잡는다 |
| B3 | `check-cqrs` · `B3-command-read`·`B3-query-write`·`B3-undeclared-port`·`B3-declaration`·`B3-adapter-table` | 선언 형식·usecase 방향·어댑터 스키마 대조(DV-043). **한계**: 방향은 `usecase/command/`·`usecase/query/` 아래 파일이 같은 모듈의 포트 파일을 직접 임포트하는 간선만 판정한다 — 서비스·헬퍼를 거친 간접 경로와 그 밖 디렉토리의 usecase 는 보지 않는다. 어댑터 대조의 판정 단위는 파일이고, 표는 `schema.ts` 직접 임포트만 본다(전이·재수출·원시 SQL·동적 임포트는 못 잡는다). 표 지도는 `schema.ts` 의 `export const x = <스키마>.table(…)` 직접 호출만 읽어, `export { x }`·`as` 단언으로 감싼 표는 지도에 없으므로 그 표를 임포트한 어댑터는 위반 없이 지나간다. 선언했지만 안 건드린 표는 위반이 아니고 읽기·쓰기 연산 방향은 보지 않으며, `port-kinds.json` 을 둔 모듈만 대상이다 |
| B4 | dependency-cruiser · `B4-deep-module`·`B4-deep-outside`·`B4-deep-compose`·`B4-deep-db` | 구현. 조립(`apps/*/src/compose/`)은 `B4-deep-outside` 에서 빠지고 `B4-deep-compose` 가 맡는다 — 모듈의 `index.ts` 와 `adapter/` 만 임포트하고 `domain/`·`usecase/` 같은 깊은 경로는 막는다(Q2). 조립 밖 앱 코드가 `adapter/` 를 임포트하면 `B4-deep-outside`(와 구현 모듈이면 `B13-impl-app`)가 잡는다 |
| B5 | `scripts/arch.ts` · `B5-module-cycle` — 파일 간선을 `apps/<a>`·`modules/<m>`·`packages/<p>` 로 접어 강연결요소로 판정(같은 패키지 안 파일 순환은 대상 아님, type-only 간선도 센다) | 구현 |
| B6 | dependency-cruiser · `B6-adapter` | 구현. 조립이 어댑터를 받는 경로는 B4 의 `B4-deep-compose` 예외다 — 모듈 `index.ts` 는 어댑터를 다시 내보내지 않고(`index` → `adapter` 가 B6 위반이라서) 조립이 `adapter/` 를 직접 임포트한다(Q2, S1-14) |
| B7 | dependency-cruiser · `B7-packages-up`·`B7-modules-up`·`B7-kernel` | 구현 |
| B8 | dependency-cruiser · `B8-web` | 구현 |
| B9 | `check-purity` · `B9-env` / dependency-cruiser · `B9-process-import` | 구현. `import { env } from "node:process"` 는 `process.env` 접근 노드가 없어 `B9-env` 를 우회하므로 임포트 규칙을 함께 둔다. `check-purity` 절은 AST 노드로 `process.env`·`Bun.env`·`import.meta.env` 와 같은 접근의 다른 표기(`process`·`Bun` 의 `?.env`·`["env"]`, `globalThis.process` 경유, `(process as X).env`, 구조분해 `{ env } = process`·`Bun`(따옴표·계산식 키·중첩·타입 주석·주석이 낀 것 포함), `bun` 에서 `env` 명명 임포트·재내보내기)를 잡는다 — 줄바꿈·공백·주석은 노드가 아니라서 한 줄이든 포매터가 여러 줄로 나눈 것이든 같다. 주석·문자열 안의 `process.env` 는 코드가 아니므로 잡지 않는다. **한계**: 이름공간·기본 임포트(`import * as b from "bun"`)의 `b.env`·별칭 변수(`const p = process`)·`require("bun")`·키를 변수로 계산하는 접근(`process[key]`)은 스코프·값 추적이 없어 못 잡고, `process`·`Bun` 을 지역 변수로 가려도 같은 이름이면 잡는다(세 규칙 공통의 한계는 아래 "검사하지 않는 것" ⑤) |
| B10 | dependency-cruiser · `B10-infra` | 구현 |
| B11 | `check-purity` · `B11-write`·`B11-raw-sql`(ADR-025 — raw SQL 은 `adapter/postgres/raw/` 에서만) | 구현. `B11-write` 는 속성 `insert`·`update`·`delete` 의 호출(객체는 따지지 않아 `Map`·`Set` 의 같은 이름 메서드도 걸린다)과, 첫 인자가 문자열·템플릿 리터럴(이어 붙인 것 포함)이거나 `sql.raw` 로 시작하는 체인인 `execute` 호출(`execute<Row>(`·`execute?.(` 포함)을 AST 노드로 잡는다 — `.execute(` 전체를 막으면 usecase 의 `handler.execute(cmd)` 관례가 걸리고, 변수로 넘긴 SQL 은 값 추적이 없어 못 잡는다. **`B11-write` 의 제외 경로는 셋이다**(`check-purity.ts` 의 `B11_WRITE_EXEMPT`) — `packages/infra/src/memory/`(메모리 구현)·`packages/testkit/src/`(시험 대역): 거기의 `Map.delete` 는 DB 쓰기가 아니라서다(Q3). `packages/infra/src/crypto/`: `node:crypto` 의 `cipher.update` 가 같은 이름이라서다(DV-033). 객체를 따지지 않는 한계를 경로로 막는 것이라, 그 대가로 이 경로들의 실제 DB 쓰기는 이 규칙이 못 본다 — 그래서 DB 를 임포트하지 않는 곳만 둔다. Postgres 쓰기는 이 경로들에 두지 않는다. `B11-raw-sql` 은 식별자 `sql` 의 태그 템플릿(`sql<number>` 처럼 타입 인자가 붙은 것 포함)과 `sql.raw(…)` 호출 둘을 보며, `db.sql` 같은 다른 객체의 속성이나 `sql` 별칭은 보지 않는다 |
| B12 | — | 구현하지 않음(P0 §2.4 의 제안 단계) |
| B13 | dependency-cruiser · `B13-impl-module`·`B13-impl-app`·`B13-contract` / `scripts/check-contract-version.ts` · `CV-no-version`·`CV-no-lock`·`CV-lock-invalid`·`CV-not-bumped`·`CV-lock-stale` / `scripts/check-isolated.ts` · `ISO-unknown-dep`·`ISO-type-missing`·`ISO-bundle` | 임포트 규칙 + 버전 게이트 + 격리 검사 구현(S1-18). **버전 게이트**: 대상은 `modules/*-contract`·`packages/kernel`·`packages/protocol`(ADR-052 결정 3), 기준선은 패키지별 `contract.lock.json`(`{ version, hash }`, 해시는 `src/**/*.ts`·`golden/**/*.json` 의 정렬 경로와 LF 정규화 내용의 sha256). 내용이 바뀌었는데 버전이 오르지 않으면 `CV-not-bumped`, 버전을 올렸는데 lock 을 안 고쳤으면 `CV-lock-stale`(이게 없으면 한 번 올린 뒤 같은 lock 으로 무한히 통과한다). 버전을 올린 뒤 `bun run check:contract-version --update` 로 lock 을 쓰며, 버전이 안 오른 패키지의 lock 은 쓰지 않는다. **한계**: 주석·서식 변경도 해시가 바뀌고, minor/major 구분은 판정하지 않는다. **격리 검사**: 모듈마다 임시 디렉토리에 그 모듈과 선언한 `dependencies` 의 `@pf/*`(전이 포함)만 복사해 `tsc` 로 타입체크(`@pf/*` 를 못 찾는 TS2307 만 집계 — 번들은 `import type` 의존 누락을 못 본다, G11 기준 4)하고 `src/index.ts` 가 있으면 `bun build` 로 보조 확인한다. **한계**: `@pf/*` 의존의 충분성만 보증한다(npm 의존·Bun 타입은 임시 디렉토리에 없어 다른 오류는 버린다). 시험·devDependencies 는 복사하지 않는다. `@pf/protocol` 의 모듈별 이벤트·DTO 분리는 지금 옮길 실물이 없어 규칙(대상 정의와 이 칸)으로만 실현한다 — 모듈 고유의 이벤트·DTO 는 `@pf/<m>-contract` 에 두고 `@pf/protocol` 에는 공용 봉투·상수만 둔다(DV-032) |
| B14 | dependency-cruiser · `B14-identity` / `scripts/check-migration-isolation.ts` · `MS-foreign-schema` | 임포트 규칙 구현(S1-5). 마이그레이션 SQL 절은 S1-18 이 구현했다(S1-5 에서 이관, 편차 DV-005): `modules/<m>/migrations/*.sql` 에서 주석·문자열 리터럴을 지우고 `<스키마>.<객체>` 한정 이름의 스키마가 이 모듈(디렉토리 이름 = 스키마 이름)·그 읽기 스키마 `<모듈>_read`·`public`·`pg_catalog`·`information_schema`·`pf_migrations` 가 아니면 위반이다(`NEW`·`OLD`·`EXCLUDED` 제외). arch 에 합치지 않는다 — arch 는 TS 임포트 그래프를 본다. **한계**: 한정하지 않은 이름(`search_path` 의존)·동적 SQL·`CREATE SCHEMA <다른 모듈>` 은 못 보고, 별칭의 열 참조(`x.id`)와 달러 인용 안의 일반 텍스트는 오탐이다 |
| (공통) | dependency-cruiser · `unresolvable` / `scripts/arch.ts` · `GUARD-empty`·`GUARD-uncruised` | 해석 안 되는 지정자는 경로 규칙을 조용히 피하므로 그 자체가 위반이다. 가드는 독립 열거한 소스가 0 개이거나 결과의 로컬 소스에 빠진 것이 있으면 실패시킨다. 열거는 dependency-cruiser 가 읽는 범위와 같다 — `.ts`·`.tsx`·`.mts`·`.cts`·`.js`·`.jsx`·`.mjs`·`.cjs` 와 점 디렉토리 — 그리고 `check-purity` 가 같은 열거를 쓰므로 `.mts`·`.js`·`.hidden/` 아래 파일도 B9·B11·시간·난수가 본다 |

**범위 원칙**: 계층·순수성·환경·시간·쓰기·보조 포트 규칙(B1·B2·B6·B9~B11)은 제품 소스(`apps|modules|packages/<단위>/src/**`)에만 건다 — 시험은 정당하게 환경을 읽고 가짜·보조 구현을 쓴다. 패키지 경계 규칙(B4·B5·B7·B8·B13·B14)은 시험을 포함한 제품 트리 전체에 건다 — 모듈과 함께 떨어져 나갈 시험이 다른 모듈 구현에 붙으면 추출이 깨진다(ADR-052). 단 `kernel`(B7)과 계약 패키지(B13)가 "자기 밖 아무것도 임포트하지 않는다" 는 `src/` 에만 건다 — 그 패키지의 시험은 `bun:test` 를 임포트한다. B4 가 `packages/db` 에 허용한 스키마 진입(`adapter/postgres/schema.ts`)은 B7(`packages` ↛ `modules`)에서도 예외다 — 두 규칙이 서로 모순되지 않게 했다.

**검사하지 않는 것**: ① 전역 API 를 통한 I/O(`fetch`·`globalThis` 경유) ② `usecase/event/` 의 포트 종류(B3 는 `command`·`query` 만 본다) ③ testkit 이 제품 번들에 섞이는 경계(`features/16` 77행 — S1-10) ④ 동적 경로 임포트(템플릿·변수 경로의 `import()`) — 정적 임포트만 쓰는 저장소 관례에 기댄다 ⑤ `check-purity` 규칙(B9·B11·시간·난수) 전부 스코프·값 추적이 없다 — 이름이 같은 전역을 가리는 지역 변수를 구별하지 못하고, 별칭·구조분해로 옮긴 API·변수로 넘긴 SQL 문자열·`require` 경유는 구조만으로는 못 잡는다. 구문 오류로 파싱되지 않는 제품 소스는 조용히 통과하지 않고 `bun run arch` 가 경로를 담은 오류로 실패한다.

**문서 자체의 모호점**: B4·B6·§1.1 `exports` 가 조립이 어댑터를 어떤 경로로 받는지(`index` 가 어댑터 팩토리를 내보내는가 — 그러면 `index` → `adapter` 가 B6 위반)를 정하지 않았던 것은 첫 모듈(S1-14 `modules/events`)이 닫았다 — 조립이 `adapter/` 를 직접 임포트하는 예외(`B4-deep-compose`)를 두고 통과·위반 픽스처(`scripts/fixtures/arch/…/apps/api/src/compose/`·`routes/adapter.ts`)를 만들었다. 모듈의 `package.json` `exports` 는 조립이 받을 어댑터 파일만 하위 경로로 연다(`@pf/events/adapter/postgres/audit-writer`). 남아 있던 모호점 하나 — §2 의존 다이어그램의 `GB → ID`·`RT → ID` 가 B14(모듈은 identity 를 호출하지 않는다)와 부딪히던 것은 B14 기준으로 닫았다(S2-1, 2026-11-28) — 두 화살표를 지웠다. 모듈은 identity 를 호출하지 않고 행위자는 조립부가 넘긴다(`features/10-identity.md` §1).

**B3 를 파일명 정규식으로 쓰지 않는 이유**: 읽기 포트 `entry-view-repository.ts` 는 `*-repository` 글롭에도 걸려, `usecase/query/**` 가 읽기 포트를 임포트하면 쓰기 포트로 **오탐**한다(`*-view-repository` 를 제외하는 정규식을 쓰더라도 `*-read-repository`·`*-projection-repository` 같은 새 이름에서 다시 샌다). 그래서 이름이 아니라 스키마 객체(어느 스키마의 표를 읽고 쓰는가)를 정본으로 하고, 이름 관례(`*-repository` 쓰기, `*-view-repository` 읽기)는 사람이 읽는 힌트로만 남긴다. 시험: 읽기 포트를 쓰는 query usecase(통과), 쓰기 포트를 쓰는 query usecase(실패), 읽기 포트를 쓰는 command usecase(실패), X3 의 `GetTrace`(통과)를 한 벌씩 두는 규칙 픽스처.

**S1-5 가 구현한 범위와 선언 형식**: `modules/<m>/port-kinds.json` 은 `{ "ports": { "<모듈 디렉토리 기준 포트 파일 경로 — 예 src/port/entry-repository.ts>": { "kind": "write" | "read" | "none", "tables": ["<스키마>.<표>", …], "adapters"?: ["<모듈 디렉토리 기준 어댑터 경로 — src/adapter/…>", …] } } }` 이고(`none` 은 DB 표를 건드리지 않는 포트 — 토큰·해시·외부 API 등 — 라 `tables` 는 빈 배열이어야 하고 읽기·쓰기 검사를 받지 않는다), `modules/cqrs-exceptions.json` 은 `{ "exceptions": [{ "id": "X<n>", "reader": "<검사 루트 기준 usecase 또는 포트 파일 경로>", "schemaObject": "<스키마>.<표>" }] }` 다(`reader` 를 파일 경로로 정한 것은 P0 §2.4 의 "usecase 또는 포트" 를 기계가 모호하지 않게 읽기 위해서다). 표의 스키마는 `<m>` 또는 `<m>_read`(§3), 읽기 포트는 `<m>_read` 표만 선언하고(예외 등재분 제외), 쓰기 포트는 `<m>` 표를 하나 이상 갖는다. 계약 패키지(`-contract`)에는 선언을 두지 않는다. 실저장소의 `cqrs-exceptions.json` 은 첫 X 독자가 생기는 작업(X4 — S2-1)이 만든다. **S1-5 는 선언의 형식·정합과 usecase 방향까지 판정했고, 어댑터가 `schema.ts` 에서 임포트한 표와 선언의 대조(`B3-adapter-table`)는 S2-1 이 이어받아 구현했다**(편차 DV-005·DV-043). `adapters` 는 선택 필드이고 `src/adapter/` 아래 정규화된 경로의 중복 없는 배열이어야 하며, 같은 어댑터를 여러 포트에 적으면 그 포트들 `tables` 의 합집합과 비교한다. 규칙 픽스처는 `scripts/fixtures/arch/` 에 있다.

시간·난수 직접 호출 금지(`Date.now`, `new Date()`·괄호 없는 `new Date`·`new` 없는 `Date()`, `Math.random`, `crypto.randomUUID`·`crypto.getRandomValues`, `performance.now`, `Bun.nanoseconds`, `Temporal.Now.*` in `domain`·`service`)는 임포트가 아니라 호출이라 dependency-cruiser 로 못 잡는다 → **`scripts/check-purity.ts`**(대상 디렉토리 소스의 AST 노드 판정)로 CI 에서 확인한다(위반 ID `B2-time-random`). 줄바꿈은 노드를 바꾸지 않으므로 포매터가 `crypto`·`performance` 호출을 `.` 앞에서 나눈 것(`crypto` 와 `.randomUUID()` 사이가 줄바꿈)도 잡는다. Biome 내장 규칙으로는 속성 단위(`Date.now`·`Math.random`) 금지가 없다(S1-5 에서 `biome explain noRestrictedGlobals` 로 확인, Biome 2.6.8, 2026-11-16 — 전역 이름 전체를 막아 값 변환인 `new Date(value)` 까지 걸린다). GritQL·`noProcessEnv` 는 S1-5 에서 평가하지 않았고, 판정 메커니즘은 S1-5b 에서 swc AST 로 정했다(DV-008).

```mermaid
flowchart LR
    SRC["변경된 소스"] --> BIO["biome check<br/>포맷 · 린트"]
    BIO --> TSC["tsc -b --noEmit<br/>타입"]
    TSC --> DC["dependency-cruiser<br/>B1·B2·B4·B6~B10·B13·B14"]
    DC --> CQ["check-cqrs.ts<br/>B3 스키마 객체 기준"]
    CQ --> PUR["check-purity.ts<br/>B9·B11 + 시간·난수<br/>(arch.ts 가 셋을 돌려 합치고 B5·가드를 맡는다)"]
    PUR --> GEN["gen-schema.ts --check<br/>protocol 스키마 최신 여부"]
    GEN --> TST["bun test<br/>unit"]
    TST --> OK["통과"]
```

## 6. bun 스크립트

루트 `package.json` 의 `scripts`(워크스페이스 일괄은 `bun run --filter`):

| 스크립트 | 하는 일 |
|---|---|
| `dev` | 인프라(compose.dev) 기동 + api·ws-gateway·worker·web 를 `bun --watch` 로 병렬 실행 |
| `dev:api` · `dev:ws` · `dev:worker` · `dev:web` | 개별 실행 |
| `build` | web `next build`(standalone), 서버 번들 점검 |
| `typecheck` | `tsc -b --noEmit` |
| `lint` / `format` | `biome check` / `biome format --write` |
| `arch` | `bun scripts/arch.ts` — dependency-cruiser API 1회(swc 파서) + 비공허성 가드 + B5 + `scripts/check-cqrs.ts` + `scripts/check-purity.ts` 를 전부 돌려 위반을 합친다. 위반이거나 가드가 걸리면 종료 1. 검사 루트는 `apps`·`modules`·`packages`·`scripts`·`test` 다섯 개이고 `scripts/fixtures/` 는 제외 |
| `migration:immutable [--base <ref>]` | `bun scripts/check-migration-immutable.ts` — 이미 적용된 마이그레이션(`modules/<m>/migrations/*.sql`·`meta/_journal.json`)이 기준 브랜치(기본 `main`)와의 merge-base 대비 바뀌지 않았는지 커밋된 변경으로 본다. 위반이면 종료 1, 규칙은 09 §마이그레이션 `migration immutable` |
| `gen:schema` | `@pf/protocol` TypeBox → JSON Schema 내보내기. `--check` 는 변경이 있으면 실패 |
| `test` · `test:unit` | 전체 `bun test` (unit, L2). `test` 는 `test:unit` 의 별칭 |
| `test:integration` | DB 가 필요한 시험(컨테이너 또는 compose 서비스, 08). 환경변수 **`TEST_DATABASE_URL`**(슈퍼유저로 접속하는, 버려도 되는 Postgres 클러스터)이 필수이고 **없으면 건너뛰지 않고 실패한다**. 시험 파일은 `*/test/integration/` 아래에 두며 평소 `bun test` 는 루트 `bunfig.toml` 의 `[test] pathIgnorePatterns` 로 이것들을 집지 않는다. 시험 파일마다 새 DB(`pf_t_<무작위>`)를 만들어 쓰고 지운다 |
| `test:chaos` | 동시성·장애 시험(`test/chaos/`, L3, 08 §5·§7) |
| `test:e2e` · `test:load` | 교차 시험·k6 (08). `load:api` 는 API 부하(k6) 별칭 |
| `load:api` | k6 API 부하 시나리오 실행 (08 §9) |
| `build:fallback` | 정적 폴백 페이지 빌드(OB-08, F17) → `infra/nginx/fallback/` |
| `worker <cmd>` | 관리 CLI 진입점: `rebuild`, `dead-requeue`, `admin write-lock on\|off`, `retention:run` (F16 §11 정본). 예: `bun run worker dead-requeue` |
| `db:generate <모듈>` / `db:generate:custom <모듈>` | 그 모듈의 drizzle-kit 마이그레이션 생성 / raw SQL 마이그레이션 틀 (모듈별 설정, ADR-052) |
| `db:migrate [모듈…]` | 모듈 폴더별 forward-only 적용(인자 없으면 조립된 전 모듈). 적용 순서가 결과에 영향이 없어야 한다(B14). `DATABASE_URL`(또는 `DATABASE_URL_FILE`)을 `@pf/config` 로 읽고 `bun --env-file=.env` 로 로컬 `.env` 를 읽는다(없어도 실패하지 않는다). 끝에 `packages/db/roles.json` 의 권한을 적용한다(그 관리 역할이 클러스터에 먼저 있어야 한다 — TD-8 8-8). 실행기는 연결 2개(잠금 1 + 작업 1)가 필요해 `DATABASE_URL` 의 `max` 가 2 미만이면 연결 전에 거절한다. 종료 코드 **0 성공 · 1 실행·인자 오류(모르는 모듈은 연결 전) · 78 설정 오류** |
| `db:seed` | 개발 시드 (02) |
| `compose:up` · `compose:down` | 로컬 인프라 |
| `k3d:up` · `k3d:down` | 로컬 K8s 검증 환경 (02) |
| `check:classification` | 모든 Drizzle 컬럼이 `classification.ts` 에 등급(PUB·SYS·PSD·PII·HSH·ENC)을 가졌는지 검사 (ADR-026) |
| `check:roles` | 모듈의 모든 Drizzle 표가 `packages/db/roles.json` 의 `tables` 에 있는지 검사 — 명세에 없으면 권한이 0 이다 (TD-8 8-4) |
| `check:contract-version [--update]` | 계약 패키지(`modules/*-contract`·`packages/kernel`·`packages/protocol`)의 `src`·`golden` 내용이 바뀌었는데 `package.json` 버전이 오르지 않았으면 종료 1(ADR-052 결정 3). `--update` 는 버전을 올린 뒤 `contract.lock.json` 을 다시 쓴다 — 버전이 안 오른 패키지는 쓰지 않는다 |
| `check:isolated` | 모듈마다 선언한 `@pf/*` 의존만으로 타입체크·번들되는지 임시 디렉토리에서 확인한다(ADR-052 결정 5, 격리 타입체크 필수) |
| `check:migration-isolation` | 모듈 마이그레이션 SQL 이 다른 모듈의 스키마 객체를 참조하면 종료 1(B14 SQL 절) |
| `check:migration-additive [--base <ref>]` | 기준 브랜치(기본 `main`) 뒤에 더한 마이그레이션이 "추가만" 하지 않고 `-- compat: <이유>` 도 없으면 종료 1(TD-17 17-2, 09 §2) |
| `content:check` | 사이트 변수·프로필 스키마 검사. 비면 경고, `CONTENT_STRICT=1` 이면 릴리스 필수 변수가 비었을 때 실패 (12 §1.1) |
| `check` | `lint → typecheck → arch → gen:schema --check → test:unit` (CI 의 PR 검사와 같은 순서). `content:check` 는 릴리스 워크플로가 별도 실행 (09). **현재 구성은 `lint → typecheck`(S1-1)** — `arch` 는 S1-5 사용자 결정으로 아직 편입하지 않았다(CI 의 `arch` 잡 배선은 S1-6, 편차 DV-006) |

## 7. 설정 (`packages/config`)

### 7.1 클래스 구조

```mermaid
classDiagram
    class SecretString {
        -value string
        +reveal() string
        +toString() string
        +toJSON() string
    }
    class ConfigSchema~T~ {
        <<interface>>
        +fields FieldSpec[]
    }
    class FieldSpec {
        +name string
        +type string
        +default unknown
        +required bool
        +secret bool
    }
    class EnvSource {
        <<interface>>
        +lookup(name) EnvLookup
    }
    class ProcessEnvSource
    class MapEnvSource
    class FileBackedEnvSource {
        안쪽 원천 · 읽기 함수
    }
    class loadConfig {
        <<function>>
        +loadConfig(schema, source) Result~config·warnings,ConfigError~
    }
    EnvSource <|.. ProcessEnvSource
    EnvSource <|.. MapEnvSource
    EnvSource <|.. FileBackedEnvSource
    FileBackedEnvSource o-- EnvSource : 안쪽 원천(NAME·NAME_FILE 경로)
    loadConfig ..> ConfigSchema
    loadConfig ..> EnvSource
    ConfigSchema "1" o-- "*" FieldSpec
    loadConfig ..> SecretString : 비밀 필드를 감싼다

    class BaseConfig {
        +APP_ENV string
        +LOG_LEVEL string
    }
    class ApiConfig
    class WsGatewayConfig
    class WorkerConfig
    class WebConfig
    BaseConfig <|-- ApiConfig
    BaseConfig <|-- WsGatewayConfig
    BaseConfig <|-- WorkerConfig
    BaseConfig <|-- WebConfig

    class ConfigError {
        +details missing·invalid(이름+사유 코드)·violations(규칙 id)
    }
    class PermanentError
    PermanentError <|-- ConfigError
```

- `SecretString` 은 `toString`·`toJSON`·로그 직렬화에서 `***` 를 돌려준다. 값은 `reveal()` 로만 꺼낸다(로그·오류 메시지에 비밀이 새지 않게, 10 §5).
- `FileBackedEnvSource`: 안쪽 원천(`ProcessEnvSource` 또는 시험용 `MapEnvSource`)에 `NAME` 이 있으면 그것을 쓰고(둘 다 있으면 `NAME` 우선 + 경고, 파일은 읽지 않는다), 없고 `NAME_FILE` 이 있으면 그 파일 내용을 읽는다(Docker secrets 규약, 02 §5). 빈 문자열은 없음이고, 파일 끝의 `\r`·`\n` 연속과 맨 앞 BOM 한 개는 지운다. `NAME_FILE` 읽기 실패·빈 파일은 `invalid` 이며 기본값으로 가지 않는다(순서도 7.3). 둘 다 없으면 기본값이다.
- `ConfigError` 는 `PermanentError`(00 §4.3)의 하위다. 부팅 중 발생하면 재시도하지 않는다.
- 앱 스키마는 `base`(`APP_ENV`·`LOG_LEVEL`)와 공유 필드 정의(`fields`)를 병합한다(`mergeSchemas(a, b, rules?)` — 병합 뒤 두 조각의 키를 함께 읽는 교차 규칙은 세 번째 인자로 준다). **각 앱은 자기 설정 타입만 로드**하고 다른 앱의 필수 변수는 요구하지 않는다.

### 7.2 부팅 시퀀스

```mermaid
sequenceDiagram
    participant M as main.ts
    participant L as ConfigLoader
    participant S as EnvSource
    participant C as compose
    participant R as 서버·잡
    M->>L: loadConfig(ApiConfigSchema, source)
    L->>S: 필드별 lookup(name) (NAME 또는 NAME_FILE)
    S-->>L: 문자열
    L->>L: 타입 변환 · 기본값 · 필수 검사
    alt 누락·형식 오류
        L-->>M: Result.err(ConfigError: 이름 목록)
        M->>M: 비밀 값 없이 이름만 로그 후 종료 코드 78
    else 성공
        L-->>M: ApiConfig (비밀은 SecretString)
        M->>C: 설정으로 풀·어댑터·usecase 조립
        C->>R: 라우트 등록 · listen
        R-->>M: ready (/readyz 200)
    end
```

### 7.3 설정 검증 순서도

```mermaid
flowchart TD
    A["부팅"] --> B["스키마의 필드 순회"]
    B --> C{"환경 값 있음? (빈 문자열은 없음)"}
    C -- "아니오" --> D{"NAME_FILE 있음? (빈 문자열은 없음)"}
    D -- "예" --> E["파일에서 읽기 (끝 CR·LF·맨 앞 BOM 제거)"]
    E --> E2{"읽기 성공 · 내용 있음?"}
    E2 -- "아니오" --> Y
    E2 -- "예" --> H
    D -- "아니오" --> F{"기본값 있음?"}
    F -- "예" --> G["기본값 적용"]
    F -- "아니오" --> X["missing 에 추가"]
    C -- "예" --> W{"NAME_FILE 도 있음?"}
    W -- "예" --> W2["경고 name_and_file_both_set (파일은 읽지 않음)"]
    W2 --> H["타입 변환"]
    W -- "아니오" --> H
    H --> I{"형식 유효?"}
    I -- "아니오" --> Y["invalid 에 추가"]
    I -- "예" --> J{"secret?"}
    J -- "예" --> K["SecretString 으로 감쌈"]
    J -- "아니오" --> L["그대로"]
    G --> M["다음 필드"]
    K --> M
    L --> M
    X --> M
    Y --> M
    M --> N{"missing 또는 invalid 있음?"}
    N -- "예" --> Z["ConfigError → 종료 코드 78"]
    N -- "아니오" --> O["설정 객체 반환"]
```

## 8. 환경변수 스키마

`.env.example` 이 이 표의 정본 사본이다(02 §5). "사용 앱": **A**=api, **G**=ws-gateway, **W**=worker, **B**=web. 기본값이 `—` 이면 필수. 비밀 = `SecretString`, 저장소·이미지·로그에 넣지 않는다.

### 8.1 공통

| 이름 | 타입 | 기본값 | 필수 | 앱 | 비밀 |
|---|---|---|---|---|---|
| `APP_ENV` | `development`·`test`·`production` | `development` | 아니오 | AGWB | 아니오 |
| `LOG_LEVEL` | `debug`·`info`·`warn`·`error` | `info` | 아니오 | AGWB | 아니오 |
| `DATABASE_URL` | URL | — | **예** | AGW | **예** |
| `DATABASE_POOL_MAX` | int | `10` | 아니오 | AGW | 아니오 |
| `METRICS_ENABLED` | bool | `true` | 아니오 | AGW | 아니오 |
| `PUBLIC_ORIGIN` | URL (스킴+호스트) | — | **예** | AGB | 아니오 |
| `SESSION_COOKIE_NAME` | string | `__Host-sid` | 아니오 | AG | 아니오 |
| `COOKIE_SECURE` | bool | `true` | 아니오 | AG | 아니오 |
| `SESSION_TTL_DAYS` | int | `7` | 아니오 | AG | 아니오 |

- `SESSION_COOKIE_NAME` 은 개발(http)에서 `sid`, 운영 `__Host-sid`([10](10-security.md) §3). ws-gateway 가 `/ws/private` 업그레이드에서 쿠키를 파싱하므로 api 와 gateway 가 같이 쓴다.
- `PUBLIC_HOST` 는 별도 변수가 아니다 — `PUBLIC_ORIGIN` 에서 유도한다(CSP `connect-src wss://…` 등). 저장소 링크·Grafana 임베드 URL 은 환경변수가 아니라 **사이트 변수**(`site.repoUrl`·`site.metricsEmbedUrl`, [12](12-content.md) §1.1)다.

`LISTEN/NOTIFY` 전용 연결은 `DATABASE_URL` 로 따로 하나 더 연다(풀과 별개, G4). **`DATABASE_URL` 은 앱 코드에서 단일 이름이지만 값은 프로세스별 DB 역할**이다 — api `pf_api_rw` · ws-gateway `pf_gateway_ro`(읽기 전용) · worker `pf_worker_rw` · `db:migrate` 일회성 `pf_migrator`(design/10 §5.1). compose 가 서비스별 비밀 파일(`secrets/database_url_<api|gateway|worker|migrator>`)을 `DATABASE_URL_FILE` 로 연결한다.

### 8.2 api

| 이름 | 타입 | 기본값 | 필수 | 비밀 | 비고 |
|---|---|---|---|---|---|
| `API_PORT` | int | `3001` | 아니오 | 아니오 | |
| `DRAIN_DELAY_MS` | int | `0` | 아니오 | 아니오 | 종료 신호 뒤 `readyz` 503 을 유지한 채 서버를 여는 시간(ms). api 만. F16 §9.5, DV-036 |
| `GITHUB_CLIENT_ID` | string | — | **예** | 아니오 | |
| `GITHUB_CLIENT_SECRET` | string | — | **예** | **예** | |
| `GITHUB_REDIRECT_URI` | url | — | **예** | 아니오 | GitHub OAuth 앱에 등록한 콜백과 글자까지 같아야 한다. 개발: `http://localhost:8080/api/auth/github/callback`. **기본값이 없다** — 비어 있으면 api 가 종료 코드 78 로 기동하지 못한다. 오리진은 `PUBLIC_ORIGIN` 과 같아야 하고, 다르면 api 가 종료 코드 78 로 기동하지 못한다(`apps/api/src/compose/identity-routes.ts` 의 `identitySettings` 가 두 값의 `URL.origin` 문자열을 비교한다). 호스트가 다르면(`localhost` 와 `127.0.0.1` 등) OAuth 임시 쿠키가 `Domain` 없이 로그인을 시작한 호스트에 묶여 모든 콜백이 `400 oauth_state_invalid` 로 끝난다. 한계: 스킴이 빠진 값(`localhost:8080`)은 오리진이 불투명(`"null"`)이라 두 값이 모두 그렇다면 같다고 보고 통과한다([TD-15](../domains/tech-debt.md) 15-1) |
| `FIELD_KEYS` | 키링(JSON `{active, keys{id→32바이트 base64}}`) | — | **예** | **예**(api·worker) | 필드 암호화 키링 ([ADR-026](../adr/ADR-026-data-protection.md)). `FIELD_KEYS_FILE` 로 주입, 회전은 키 추가 후 `active` 변경 + 재암호화 잡 |
| `PF_LOG_DIR` | 경로 | `/var/log/pf` | 아니오 | **운영 스크립트 전용(앱 아님)** | 아니오 | 로그 아카이브 디렉터리. `/etc/pf/pf.env` 로 주입하고 **systemd 유닛 템플릿의 `@PF_LOG_DIR@` 로 절대 경로 치환**(유닛이 `$VAR` 를 확장하지 않음, 실측). rootless Docker 면 `~/.local/state/pf/logs` (F17 §16.1.1) |
| `STATUS_DIR` | 경로 | `/var/lib/pf/status` | 아니오 | W(읽기 전용 마운트) + 운영 스크립트 | 아니오 | `status/<job>/last_run.json` 위치. worker 의 `StatusFileCollector` 가 읽기 전용으로 읽는다 (F17 §16.2) |
| `DISCORD_WEBHOOK_URL` | URL | — | 운영 경보 시 | **grafana 컨테이너 전용** | **예** | Grafana 알림 연락처(Discord). `DISCORD_WEBHOOK_URL_FILE` 로 주입(Grafana 쪽은 `$__file{/run/secrets/…}`), 앱·worker 에는 주지 않는다. **누락/빈 값이면 Grafana alerting 프로비저닝 전체가 실패** — 개발은 프로비저닝을 마운트하지 않고, 운영은 배포 전 점검 (F17 §16.3, ADR-027) |
| `BACKUP_AGE_RECIPIENT` | string(`age1…` 공개키) | — | 백업 시 | 아니오 | 백업 암호화 수신자 공개키(**비밀 아님**). 개인키는 서버에 두지 않는다 (ADR-026, F17) |
| `OAUTH_STATE_SECRET` | string(32바이트 이상) | — | **예** | **예** | OAuth 임시 쿠키(`state`·PKCE verifier) 서명 키 ([06](06-auth.md) §3, ID-05). 회전 시 진행 중 로그인만 무효. api 의 로그인 필수 키는 `PUBLIC_ORIGIN`·`GITHUB_CLIENT_ID`·`GITHUB_CLIENT_SECRET`·`GITHUB_REDIRECT_URI`·`OAUTH_STATE_SECRET` 다섯이고, `.env.example` 은 `GITHUB_CLIENT_ID`·`GITHUB_CLIENT_SECRET`·`OAUTH_STATE_SECRET` 을 빈 값으로 두므로 채우지 않고 복사해 기동하면 종료 코드 78 로 멈춘다 |
| `ADMIN_GITHUB_IDS` | 숫자 ID 쉼표 목록 | — | **예** | 아니오 | 로그인 이름이 아니라 **숫자 ID** (이름은 바뀔 수 있다). **기본값이 없다** — 비어 있거나 0·음수·안전 정수가 아닌 값이 있으면 api 가 종료 코드 78 로 기동하지 못한다(`apps/api/src/compose/identity-routes.ts` 의 `identitySettings`, DV-063). 요청마다 이 목록으로 `AdminPolicy` 가 관리자를 판정한다 |
| `RATE_LIMIT_POST_PER_MIN` · `RATE_LIMIT_REACT_PER_MIN` · `RATE_LIMIT_REPORT_PER_MIN` | int | 5 · 30 · 5 | 아니오 | 아니오 | 가정 A-011: **2026-11-14 확정**(글 5/분·30/시간, 반응 30/분, 신고 5/분·20/시간 — 정본은 design/03 §1.1) |

### 8.3 ws-gateway

| 이름 | 타입 | 기본값 | 필수 | 비밀 | 비고 |
|---|---|---|---|---|---|
| `WS_PORT` | int | `3002` | 아니오 | 아니오 | |
| `WS_POLL_INTERVAL_MS` | int | `1000` | 아니오 | 아니오 | NOTIFY 보완 폴링 (ADR-023) |
| `WS_SEND_QUEUE_MAX` | int | `64` | 아니오 | 아니오 | 연결별 송신 큐 상한. 초과 시 연결 종료 (G2) |
| `WS_BACKPRESSURE_BYTES` | int | `262144` (256KB) | 아니오 | 아니오 | 적용 위치별 동작이 달라 실측으로 정한다 (ADR-022) |
| `WS_IDLE_TIMEOUT_SECONDS` | int | `120` | 아니오 | 아니오 | Elysia 기본값 |
| `WS_MAX_CONNECTIONS` | int | `400` | 아니오 | 아니오 | 탭마다 소켓이 둘(public+private)이라 동시 접속 50 이면 약 100~200 이다. 2배 여유로 초기값 400. G2 22분 소크는 1000연결에서 평탄했으나 수 시간 소크는 미실행 |

### 8.4 worker

| 이름 | 타입 | 기본값 | 필수 | 비밀 | 비고 |
|---|---|---|---|---|---|
| `WORKER_PORT` | int | `3003` | 아니오 | 아니오 | `/metrics`·`/healthz` 전용 (**`/readyz` 없음** — 라우팅 대상이 아니다, F17 §5.1) |
| `LEASE_SECONDS` | int | `30` | 아니오 | 아니오 | ADR-023 |
| `HANDLER_TIMEOUT_SECONDS` | int | `10` | 아니오 | 아니오 | `LEASE_SECONDS / 2` 이하여야 한다(부팅 시 검사) |
| `REAPER_INTERVAL_SECONDS` | int | `10` | 아니오 | 아니오 | |
| `RETRY_BASE_SECONDS` · `RETRY_FACTOR` · `RETRY_CAP_SECONDS` | int | `1` · `2` · `300` | 아니오 | 아니오 | 완전 지터 |
| `MAX_ATTEMPTS` | int | `8` | 아니오 | 아니오 | 초과 시 `dead` |
| `CLAIM_BATCH_SIZE` | int | `50` | 아니오 | 아니오 | `SKIP LOCKED` 배치 |

**구현 현황(S3)**: worker 가 읽는 전달 키는 위의 `LEASE_SECONDS`·`HANDLER_TIMEOUT_SECONDS`·`REAPER_INTERVAL_SECONDS`·`RETRY_BASE_SECONDS`·`RETRY_FACTOR`·`RETRY_CAP_SECONDS`·`MAX_ATTEMPTS`·`CLAIM_BATCH_SIZE` 8개이며 모두 1 이상이어야 한다(`apps/worker/src/config.ts`). 이 절의 나머지 전달 관련 키는 아직 없다. `MAX_ATTEMPTS`·`HANDLER_TIMEOUT_SECONDS`·`RETRY_*` 를 늘리면 worker `/healthz` 가 밀림으로 503 이 되는 시점도 늦어진다([F17](features/17-ops-observability.md) §5.1).
| `RETENTION_DAYS` | int | `7` | 아니오 | 아니오 | 세션·이벤트 이력 |
| `DEAD_RETENTION_DAYS` · `DEAD_MAX_ROWS` | int | `30` · `10000` | 아니오 | 아니오 | |
| `CHANGE_LOG_RETENTION_MINUTES` · `CHANGE_LOG_MAX_ROWS_PER_CHANNEL` | int | `60` · `10000` | 아니오 | 아니오 | |

### 8.5 web

| 이름 | 타입 | 기본값 | 필수 | 비밀 | 비고 |
|---|---|---|---|---|---|
| `WEB_PORT` | int | `3000` | 아니오 | 아니오 | |
| `API_INTERNAL_URL` | URL | `http://api:3001` | 아니오 | 아니오 | SSR 이 api 를 부르는 내부 주소 |
| `SEO_INDEXING` | `on`/`off` | `off` | 아니오 | 아니오 | 검색 색인 허용. 기본 `off`(`robots.txt` disallow + `noindex`), 공개 전환 시 `on` ([14](14-seo-and-error-pages.md)) |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` | base64 | — | 다중 인스턴스일 때만 | **예** | 단일 인스턴스에서는 생략 가능 (tech-stack.md §5) |

**지금 구현(2026-12-25)은 위 키 중 `API_INTERNAL_URL` 만 읽는다.** `apps/web/src/server/config.ts` 가 `@pf/config` 로 읽고(기본 `http://api:3001`, URL 이 아니면 던진다), BFF 전달자와 서버용 Eden 클라이언트가 쓴다. 처음 부를 때 읽는다(`next build` 가 라우트 모듈을 실행하기 때문). 운영의 `/api/*` 는 아직 nginx 가 api 로 바로 보낸다([TD-20](../domains/tech-debt.md) 20-3). `WEB_PORT`·`SEO_INDEXING` 은 읽지 않고 포트는 컨테이너의 `PORT`·`HOSTNAME` 이 정한다. 나머지는 SSR·색인 기능이 들어올 때의 설계다.

**web `proxy.ts` matcher**: `/healthz`, `/readyz`, `/metrics`, `/api` 와 정적 자원은 반드시 제외한다. 지금 값은 `'/((?!api|healthz|readyz|metrics|_next|_vercel|favicon\\.ico).*)'` 한 패턴이다(2026-12-29). 점이 든 주소도 처리해야 번역된 404 와 CSP 를 받으므로, 점 든 경로를 통째로 빼지 않고 `favicon.ico` 만 뺀다. 루트에 파일을 더하면 제외 목록에 넣는다([14](14-seo-and-error-pages.md) §1). 제외하지 않으면 로케일 협상이 이 경로를 `/en/healthz` 로 307 리다이렉트하고 따라간 결과가 404 가 된다(G3 실측: `/healthz`·`/api/time` 모두 재현).

**도구 버전(로컬 실측, 2026-11-04)**: gitleaks 8.30.1, age 1.3.2, Playwright 1.64.1(`@playwright/test`), testcontainers 12.2.1, k3d v5.9.0(k3s v1.35.5), Envoy Gateway v1.9.3, Gateway API v1.7.0 — 구현 시작 시 재조회한다([tech-stack §11.1](../domains/tech-stack.md)).

### 8.6 코드 상수로 두는 것 (환경변수가 아님)

서버와 클라이언트가 같은 값을 써야 하므로 `@pf/protocol` 의 상수다(ADR-023).

| 상수 | 값 |
|---|---|
| `ENTRY_BODY_MAX_CHARS` / `ENTRY_BODY_MAX_LINES` | 500 / 10 |
| `DISPLAY_NAME_MIN_CHARS` / `DISPLAY_NAME_MAX_CHARS` | 2 / 20 |
| `REPORT_REASON_MAX_CHARS` | 200 |
| `DISPLAY_NAME_RULES` | `control`·`invisible`·`edge_space`·`repeated_space`·`length` (`invalid_display_name` 의 `details.rule` 값) |
| `ALLOWED_EMOJI` | 고정 6종 (목록은 구현 시 protocol 에 확정) |

## 9. 미결

| 항목 | 결정 시점 |
|---|---|
| Biome 로 시간·난수 호출 금지를 표현할 수 있는지 | **내장 규칙으로는 속성 단위 금지가 없다(`noRestrictedGlobals` 확인, S1-5). GritQL·`noProcessEnv` 는 평가하지 않았다. 메커니즘은 `check-purity.ts`(swc AST)로 정했다 — S1-5b, DV-008** (§5 시간·난수 문단) |
| `WS_BACKPRESSURE_BYTES` 값 | 앱 레벨 큐 기준(256KB)으로 확정. 수 시간 소크 후 조정 |
| 속도 제한 수치 | 구현 시 (A-011) |
| 이모지 6종의 구체 목록 | protocol 작성 시 |
