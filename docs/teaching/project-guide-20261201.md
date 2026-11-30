# 코드 해설 통합본 — 지금의 저장소를 고치기 위한 안내 (S1 + S2-1 + S2 스켈레톤)

> **기준**: `main` @ `fa4fde1` (PR #10 까지 병합) 에 이 문서를 더한 시점(2026-12-01).
> **무엇이 이 문서인가**: 이전의 교육 문서 13개(S1-1~S1-6, S1 잔여 일괄, S1-17, 기술부채 2건, S2-1 선행·본체, S2 스켈레톤)를 **지금의 코드·CI·부채 장부 기준으로** 다시 쓴 하나의 문서다. 런마다 달랐던 수치(시험 개수·재작성 횟수)·커밋 메시지·"아직 실행 안 됨" 목록·이미 닫힌 부채는 뺐다. 원문은 git 이력(`docs/teaching/` 의 이전 커밋)에 남아 있다.
> **무엇이 이 문서가 아닌가**: 계약·함정의 정본은 `docs/domains/` 와 `docs/design/` 이다. 이 문서는 "어디를 고치면 되는가"와 "왜 그렇게 됐는가"를 잇는 길잡이이고, 열린 부채의 정본은 `docs/domains/tech-debt.md` 다(여기에 옮겨 적지 않는다).
> **저작**: 전부 AI 작성(Authorship: G). 사용자가 직접 쓴 코드는 `modules/identity/src/domain/token-hash.ts` 와 그 시험의 `직접 작성(H)` 블록뿐이며 표기가 보존돼 있다.

---

## 1. 지금 저장소는 어떤 모양인가

Bun 1.4.4(`.bun-version` 고정) 워크스페이스. 모듈 경계는 `bun run arch` 가, 나머지는 CI 13잡이 지킨다.

| 위치 | 무엇 | 비고 |
|---|---|---|
| `apps/api`, `apps/worker` | 프로세스와 조립 루트(`src/compose/`) | identity 가드·라우트·`revoke-sessions` CLI 파일은 있지만 **앱에 연결돼 있지 않다**(`createApiApp`·worker 명령표 그대로) |
| `packages/kernel` | `Result`, `AppError` 계층, `ValueObject`·`Entity`·`AggregateRoot`, 공통 포트(`Clock`·`IdGenerator`·`UseCase` 계열) | 공개 표면 하나(`.`) — 이름 추가는 계약 버전 영향 |
| `packages/config` | 환경변수 스키마·검증·`_FILE` 비밀·종료 코드 78 | 루트 `bunfig.toml` 이 `bun test` 의 `.env` 자동 로드를 끈다 |
| `packages/db` | 읽기 전용 풀, `UnitOfWork`, 모듈별 마이그레이션 실행기, 선언적 권한 적용(`roles.json`) | 직렬화·교착 재시도는 옵션(기본 꺼짐) |
| `packages/infra` | 기동·종료 조율, 필드 암호화(AES-GCM·키링), `PostgresEventTransport` | |
| `packages/testkit`, `packages/protocol` | 시험 도구 한 벌(`TestDb`·`FakeClock`·`FaultInjector`·하니스) / 계약 스키마 | |
| `modules/events`, `events-contract`, `observability` | 감사·이벤트 / 그 계약 / 로그 마스킹·지표 | `events` 가 실제 마이그레이션을 CI 에서 적용하는 시험의 **선례** |
| `modules/identity` | S2 — 익명 세션·GitHub 로그인. **S2-1(익명 세션 발급·해석·갱신의 도메인·포트·usecase·토큰 어댑터)만 본문이 있고, 나머지(S2-2~S2-6)는 시그니처 + `throw new Error("not implemented: <행> <심볼>")`** | `grep -rn "not implemented" modules/identity apps/*/src/compose` 가 남은 일의 목록이다 |
| `scripts/` | 경계·분류·추적·계약·마이그레이션 검사와 `db:*`·`worker` 도구 | |

**CI 13잡**(`.github/workflows/ci.yml`): `lint`, `typecheck`, `arch`, `gen-schema`, `classification`, `roles`, `trace`, `contract`, `unit`, `integration`, `secret-scan`, `audit`, `migration-immutable`. `integration` 만 서비스 컨테이너 `postgres:18` 이 필요하다. 잡 이름을 바꾸면 `main` 브랜치 보호의 필수 상태 검사 이름도 같이 고친다. 흐름은 trunk-based: feature 브랜치 → PR → 사용자가 squash 병합.

**이 호스트(Windows + WSL2)에서 못 돌리는 것**: `@swc/core` 네이티브 바인딩 로드 실패로 `arch`·`check-purity` 계열 시험 2건이 실패하고(기준선), `gitleaks`·Postgres 는 없다. 그래서 `arch` 전체·`secret-scan`·DB 통합 시험의 **정본은 CI** 다. 로컬 초록이 CI 초록을 뜻하지 않는다. 로컬 빠른 확인은 `bun run lint && bun run typecheck && bun run check:classification && bun run check:roles && bun test`.

---

## 2. 반복해서 나온 결론 (이것만은 기억)

**가드를 만들면 "고치기 전에는 실패한다"를 본다.** 통과하는 시험은 증거가 아니다. 단언을 되돌려 빨강을 확인하고(비밀 출력 가드, `proacl` 단언, 이름 개명 등), 부분 문자열 단언은 "찾는 것이 다른 항목의 일부로도 나타나는가"를 입력 표로 먼저 돌려 본다(`owner=X/owner` 안의 `=X/` 같은 것).

**"불가능하다·확정이다"를 쓰기 전에 선례를 찾고, 무엇을 확인했는지를 같은 문장에 적는다.** S2 스켈레톤은 "CI 로도 DDL 을 못 적용한다"고 썼다가 `modules/events/test/integration/audit-writer.test.ts` 선례 한 개로 뒤집혔다. S1-5 는 "Biome 로 표현할 수 없다"를 "`noRestrictedGlobals` 로는"이라고 썼어야 했다.

**같은 부류의 우회가 두 번 나오면 하나씩 막지 말고 부류 전체를 열거한다.** `check-purity` 는 정규식으로 시작해 우회가 매 사이클 새로 나왔고, Biome 포매터의 줄바꿈 모양을 생성기로 수만 건 열거한 뒤에야 엔진을 바꿔야 한다는 결론이 났다. 이미 설치된 도구(`@swc/core`)로 구조를 볼 수 있으면 먼저 그것을 본다.

**타입이 막는 것과 런타임이 막는 것은 다르다.** 타입은 신선한 리터럴만 잡는다. 비밀을 평문으로 내보내지 않는 성질 같은 보안 계약은 런타임 가드를 하나 더 둔다.

**계약 문장은 그 경계에서 시험한다.** "빼면 사라진다"를 "표 하나를 뺀다"까지만 시험하면 "마지막 표를 뺀다"가 비어 있다. 외부 시스템의 한도(Postgres 정수 상한, 풀 연결 수 ≥ 2)는 입력 검증이 알아야 한다. 자동으로 대상을 모으는 범위를 넓히면 남의 것(확장 스키마)까지 건드리므로, 제외 기준은 이름 목록이 아니라 카탈로그로 가른다.

**정본을 바꾸는 변경은 "바뀌는 곳"뿐 아니라 "그 정본을 이미 서술한 곳"도 훑는다.** 전역 설정(`bunfig.toml` 의 `env = false`)을 바꾸면 인계 대상은 "첫 소비자"가 아니라 "모든 소비자"다.

**인계는 목록이 아니라 규칙으로 쓴다.** "이 시험의 모듈 목록을 맞춘다"가 아니라 "적용 모듈 집합이 `roles.json` 의 스키마 집합과 일치한다". 실제로 `roles.json` 에 identity 표를 넣자 `audit-writer.test.ts` 가 `schema "identity" does not exist` 로 실패했고, 그 시험이 identity 마이그레이션도 적용하도록 고쳐 닫았다.

**경로는 `URL.pathname` 이 아니라 `fileURLToPath`.** 공백·한글·Windows 에서 갈린다.

---

## 3. 무엇을 하고 싶을 때 어디를 보나

위치는 파일·심볼 이름으로만 적었다(줄 번호는 금방 어긋난다). 검증 명령이 다르면 아래 §5 를 본다.

### 3-1. 저장소·설정·빌드

| 하고 싶은 일 | 어디를 보나 | 주의 |
|---|---|---|
| 앱·패키지 추가 | 그 디렉토리의 `package.json`(`@pf/<이름>`)·`tsconfig.json`(`tsconfig.base.json` 확장), 루트 `tsconfig.json` 의 `references`, `biome.json` 허용 목록 | 패키지끼리는 `references` 가 아니라 `"@pf/<이름>": "workspace:*"` 로 의존한다(걸면 TS6310). 선언이 없으면 `tsc`·`bun test`·`arch` 가 모두 실패 |
| bun 타입이 필요한 단위 | 단위 `tsconfig.json` 의 `"types": ["bun"]` | 빼면 `bun:test`·`Bun` 을 못 찾는다 |
| 타입 엄격도·TypeScript 버전 | `tsconfig.base.json`, 루트 `package.json`, `docs/domains/tech-stack.md`, `docs/design/01-repository-structure.md` §4 | 올릴 때 dependency-cruiser 경고(`tech-stack.md`)를 먼저 읽는다. TypeScript 7.0.2 정확 고정 |
| Bun 버전 | `.bun-version` 과 `package.json` 의 `packageManager` 를 함께 | 워크플로는 건드리지 않는다. 호스트가 1.4.5 여도 CI `--frozen-lockfile` 이 `bun.lock` 변경을 받는지 PR 에서 확인 |
| 환경변수 추가 | `packages/config/src/schemas/fields.ts` 한 줄(공통 키는 `base.ts`) → 쓰는 앱 스키마에 포함 → `.env.example` → `docs/design/01-repository-structure.md` §8 | **한 변경에** 같이. 안 하면 `env-example.test.ts` E1·E2 가 빨개진다(PR #6 이 실제로 이렇게 빨개져 닫혔다). 실제 값은 넣지 않는다 |
| 앱 설정 스키마 | `mergeSchemas(baseSchema, defineSchema({...}), [교차 규칙])` | 교차 규칙은 필드 오류가 없을 때만 돈다. 오류는 값 없이 이름만 담은 `ConfigError`, 종료 코드는 `exitCodeFor`(설정 오류 전용 78) |
| 비밀 필드 | `field.*({ secret: true })` | 비밀에는 기본값 금지 — 타입(오버로드)과 `build` 런타임 가드 **둘 다**. 오버로드 순서가 틀리면 `SecretString` 이 `string` 으로 추론된다 |
| `.env` 가 필요한 명령 | `bun --env-file=.env <명령>` | 루트에서 도는 `bun test`·`bun <파일>` 은 `.env` 를 읽지 않는다. `[test] preload` 를 넣으면 `scripts/bunfig-env.test.ts` D2 가 빨개진다 |
| 시간·난수 직접 호출 금지 범위 | `scripts/check-purity.ts` 의 `TIME_RANDOM_MEMBERS` 에 `[객체, 속성]` 추가 + `check-purity.test.ts` 양·음성 | `Temporal.Now.*` 는 잡는다. 구조분해·별칭(`const d = Date; d.now()`, `{ Now } = Temporal`)은 **여전히 못 잡는다** — 판정 함수(`timeRandomMember`)와 AST 분기를 고쳐야 한다 |

### 3-2. 오류·도메인 기반(kernel)

| 하고 싶은 일 | 어디를 보나 | 주의 |
|---|---|---|
| HTTP 상태·기본 code·재시도 값 | `errors.ts` 의 `APP_ERROR_TABLE` 행 + `errors.test.ts` 기대표 | 정본 문장 `docs/design/00-system-overview.md` §4.3 도 맞춘다 |
| 오류 클래스 추가 | `AppErrorKind` → 표 행 → 클래스(`override get kind()` 한 줄) → `index.ts` 열거 시험 | 부모는 `DomainError`(요청 경로)·`InfraError`(인프라) 중 고른다. 공개 이름 추가는 계약 버전 영향 |
| 코드별로 재시도가 갈리는 오류 | `GithubUpstreamError` 를 본떠 `isRetryable` 덮어쓰기 | 훅 안에서 인스턴스 필드를 읽지 않는다 |
| 오류를 응답·로그에 싣기 | (`errorToResponse` 는 `apps/api` 몫 — CM-03) | 오류 객체의 `kind`·`message`·`cause` 는 JSON 에 안 나온다. 생성자는 `super` **앞**에서 `code` 를 구해 메시지로 넘긴다(열거 가능성이 달라지기 때문) |
| 시각 값 객체 | `ValueObject.equals` 를 덮어쓴다 | `Date` 는 참조 비교라 기본 `equals` 가 틀린다. `Uint8Array` 도 같다(`TokenHash`) |
| `Result` | 평면 유니온 + 이름공간 함수(`Result.ok`·`Result.err`) | 메서드 클래스로 만들면 `if (!r.ok) return r;` 가 TS2322 |
| 포트 추가 | `src/ports/` 새 파일 + `index.ts` | `CommandHandler`·`QueryHandler` 는 빈 확장이라 컴파일러가 구분 못 한다 — 구분은 `check-cqrs` 몫 |

### 3-3. DB·마이그레이션·권한(`packages/db`)

| 하고 싶은 일 | 어디를 보나 | 주의 |
|---|---|---|
| 새 마이그레이션 모듈 | `modules/<이름>/migrations/` + `meta/_journal.json`, 이름은 `^[a-z][a-z0-9_]*$` | 저널 `when` 은 앞 항목보다 커야 한다. **병합 후 마이그레이션 파일은 불변**(`migration-immutable`) — 고치려면 `0001_*.sql` 을 새로 |
| 표·열에 권한 부여 | `packages/db/roles.json` | 역할은 `roles` 에 먼저 적는다. 접속 역할(소유자)을 넣으면 거절. `roles.json` 에 표를 넣는 순간 **그 스키마가 있는 모든 통합 시험**이 대상이다(아래) |
| 시퀀스·함수 권한 | `roles.json` 선택 키 `sequences`·`functions`(`"<스키마>.<이름>": { 역할: 권한[] }`) | 파서 `roles-spec.ts`, 문장 `adapter/postgres/raw/grants.ts`. 전역 `alter default privileges … revoke execute … from public` 이 걸려 있다 — `in schema` 형태로 바꾸지 않는다(효과 없음) |
| 권한 적용을 쓰는 통합 시험 | 선례 `modules/events/test/integration/audit-writer.test.ts`, `modules/identity/test/integration/migration.test.ts` | 권한 단계는 `roles.json` 의 **모든** 표에 회수 문장을 낸다. 시험이 적용하는 모듈 집합은 `roles.json` 의 스키마 집합과 같아야 한다(오늘의 `db:migrate` 와 같은 모듈, 이름순) |
| 트랜잭션 재시도 | `unit-of-work.ts` 의 `MAX_RETRIES`·`RETRYABLE_SQLSTATES`·`retryDelayMs` | 옵션 `TxOptions.retryOnSerialization`(기본 꺼짐), 40001·40P01 이면 롤백→지터→`fn` 재실행 최대 2회. 시험 `retry-policy.test.ts`(L2)·`integration/unit-of-work.test.ts`(L3). CI 에서 깨지면 `retryableSqlstate`(`errno` 가정)와 시험의 `raise` 헬퍼부터 |
| 풀·연결 수 전제 | `migrations.ts` 의 풀 크기 검증 | 실행기는 잠금을 쥔 채 같은 풀에서 연결을 하나 더 쓴다 → **연결 ≥ 2 필요**(`?max=1` 이면 영구 정지). 하한을 바꾸면 L2 `validation.test.ts`·L3 `migrations.test.ts` 를 함께 |
| 트랜잭션 시간 제한 | `adapter/postgres/raw/tx-settings.ts` | 상한 2147483647 은 Postgres 한계 |
| 읽기 핸들 메서드 추가 | `pool.ts` | 타입 `Pick` 과 `readOnly` 를 **둘 다**. 쓰기 가능한 메서드는 넣지 않는다 |
| 손으로 쓰는 SQL | `adapter/postgres/raw/` 안에만 | 밖이면 `arch` B11 이 막는다. `docs/adr/ADR-025-query-layer.md` 의 raw 레지스트리에도 행을 더한다 |
| 공개 표면 | `packages/db/src/index.ts` | 이름 하나씩 열거, `export *` 금지 |
| `db:migrate` | `scripts/db-migrate.ts` | 78 은 `@pf/config` 의 `exitCodeFor` 가 정한다. 연결 주소를 출력하지 않는다 |
| 통합 시험 실행 | `TEST_DATABASE_URL=postgres://postgres:…@127.0.0.1:5432/postgres bun run test:integration` | `bunfig.toml` 이 `**/test/integration/**` 를 일반 `bun test` 에서 제외한다 — **`bun test <통합 경로>` 는 0 개를 돌린다**. 루트에서 `test:integration` |

권한 회수는 "명세의 스키마"가 아니라 "소유 스키마 ∪ 명세 스키마"에서 도출하되, 확장이 설치된 스키마(PUBLIC USAGE 유지)와 확장 소속 스키마는 카탈로그로 가려 건드리지 않는다. 명세에서 역할을 뺀 재적용은 그 역할의 기존 권한을 **회수하지 않는다**(TD-8 8-7 — 역할 폐기는 사람이 `DROP OWNED BY` → `DROP ROLE`).

### 3-4. 경계 검사(`arch`)

`bun run arch` = dependency-cruiser 그래프 규칙(swc 파서, B1~B14) + `check-purity`(swc AST 순회) + `check-cqrs`. 위반이거나 검사 대상이 0건이면 종료 1.

| 하고 싶은 일 | 어디를 보나 | 주의 |
|---|---|---|
| 새 purity 규칙 | `scripts/check-purity.ts` 판정 함수 + `RULES` | 규칙 ID 는 `PURITY_RULE_IDS` 가 `RULES` 에서 파생. 양성·음성 시험 쌍 |
| 래퍼 투명 범위(`as`·`!`) | `WRAPPER_FIELD` | 지우면 단언 뒤 접근을 놓친다 |
| 줄 번호가 어긋남 | `parseWithLines`·`lineStarts` | 바이트 기준. 한글·이모지·CRLF·BOM·셰뱅 시험 묶음을 먼저 |
| swc 버전 변경 | 루트 `package.json` 의 `@swc/core` | 누적 동작이 생기면 span 보정 가드를 이전 버전에서처럼 재증명 |
| Windows 에서 `@swc/core` 로드 실패 | 환경변수 `SWC_NATIVE_BINDING_CACHE`(본인 소유·타 사용자가 교체 못 하는 절대 경로), `docs/design/02-dev-environment.md` §3 | |
| 경로 구분자 문제 | `arch.ts` 의 `enumerateSources`·`readDeclarations` | `/` 로 통일 |
| 포트 종류 선언 | `modules/<m>/port-kinds.json` | `kind` 는 `write`·`read`·`none`. 표를 건드리면 `none` 금지, `tables` 는 `<스키마>.<표>`. **`none` 은 `tables: []` 만**이고 방향 검사(B3)를 면제받는다 |
| 다른 모듈 표를 읽는 포트 | `modules/cqrs-exceptions.json` 에 행(X4 등) | 정본은 `docs/design/phases/00-platform-evolution.md` §2.4 |

`check-purity` 가 구조를 보는 엔진이 된 사정: 정규식은 우회가 사이클마다 새로 나와(Biome 가 긴 인자를 다음 줄로 내리는 모양까지) 결정 자체가 틀렸다고 판정됐고, AST 로 교체됐다(TD-1 닫힘). 그래도 한계는 있다 — 위 구조분해·별칭, 그리고 B11-write 가 **객체를 따지지 않는다**(§4 의 함정).

### 3-5. CI·보안 규칙

| 하고 싶은 일 | 어디를 보나 | 주의 |
|---|---|---|
| 잡·DB 버전·헬스체크·타임아웃 | `.github/workflows/ci.yml`(모든 잡 `timeout-minutes: 15` — 성능 게이트가 아니라 매달림 검출) | `integration` 의 `TEST_DATABASE_URL` 비밀번호는 버려지는 클러스터 값이라 비밀이 아니다 |
| 액션 버전 | `ci.yml`·`.github/actions/setup-bun/action.yml` 의 `uses:` 커밋 SHA 와 뒤 주석 버전 | 입력 이름이 바뀌었는지 그 태그의 `action.yml` 대조 |
| 보안 6규칙 | 일회성 점검이었고 시험으로 남아 있지 않다 | 자동화하려면 별도 작업 |
| 분류·역할·계약 | `check:classification`(schema.ts 가 있는 모듈의 모든 열이 보호 등급 맵에 있어야 함), `check:roles`, `check:contract-version`, `check:isolated`, `check:migration-isolation` | |

### 3-6. 기동·종료·암호화·로그(`packages/infra`, `modules/observability`)

| 하고 싶은 일 | 어디를 보나 | 주의 |
|---|---|---|
| 종료 grace·종료 코드 | `packages/infra/src/lifecycle/shutdown-coordinator.ts` 의 `DEFAULT_GRACE_MS`, `exit-codes.ts` | grace 는 Compose `stop_grace_period`(30초)보다 짧게. 종료 신호 뒤 `readyz` 503 구간은 `DRAIN_DELAY_MS` 로 서버를 연 채 기다린다 |
| 기동 단계(phase) 추가 | 앱 `compose/` 의 `build()` | 오름차순 시작·내림차순 정지, 같은 phase 는 build 순서 |
| 암호화 키 추가·회전 | `FIELD_KEYS`(JSON `{ active, keys }`), `keyring.ts` | 키는 32바이트 base64(44자), 새 `active` 는 `keys` 안에 있어야 한다 |
| 로그 마스킹 | `modules/observability/src/redactor.ts` 의 `DENY_KEYS`·`VALUE_PATTERNS` | 패턴 순서 유지. 오탐은 목록에 함께 적는다 |
| 계약 lock·마이그레이션 격리 | `scripts/check-contract-version.ts`, `scripts/check-migration-isolation.ts` | |
| 시험 도구 | `packages/testkit/src` | **제품 소스로 취급**돼 B9-env 대상이다 — `TestDb` 같은 도구는 환경변수를 직접 읽지 않고 URL 을 인자로 받는다 |

L3(DB 필요) 시험은 로컬에서 직접 돌리려면 `bun run compose:up`(호스트 포트 55432) 후 `bun run db:migrate`. 로컬 compose 점검의 사람 확인은 WSL2 + Docker 로 TD-8 8-8 에서 실측해 닫혔다.

### 3-7. 문서·장부

- 표 셀에 코드 조각을 넣을 때는 개행·탭을 문자가 아니라 `\n`·`\t` 글자로 쓴다(인라인 코드 스팬은 표 행 하나를 넘길 수 없다 — `docs/deviation-log.md` 가 이것으로 깨진 적이 있다). 행 번호가 연속인지, `|` 열 수가 헤더와 같은지 센다.
- 설계와 코드가 어긋나면 설계 문서를 고치고 `docs/deviation-log.md` 에 DV 행을 더한다. **DV 번호는 병합 때 겹칠 수 있다**(S2-1 이 DV-037·038 을 쓰는 동안 스켈레톤도 같은 번호를 썼다 → S2-1 쪽을 DV-040·041 로 옮겼다).
- 미룬 것은 `docs/domains/tech-debt.md` 에 TD 로 적는다 — 무엇/왜 지금 안 했나/누가·언제까지/닫는 방법·완료 판정. 닫으면 지우지 말고 "닫힌 항목" 표로 옮기며 상태·날짜·커밋을 적는다.

---

## 4. identity 모듈 — 지금 상태와 함정

흐름의 정본은 `docs/design/features/10-identity.md`(F10)의 클래스·시퀀스 다이어그램이다.

### 4-1. 이미 있는 것(S2-1)

- **값 객체**: `GithubId`(bigint)·`UserId`·`SessionId`·`DisplayName`·`ActorKey`·`RawSessionToken`(원문은 `toString()`·`toJSON()` 이 `***` — 공개 필드로 두면 `JSON.stringify` 로 샌다, `reveal()` 로만 꺼냄)·`TokenHash`(바이트, `equals` 를 덮어씀). 각각 `domain/` 아래 한 파일.
- **정책**: `SessionPolicy.create(ttlDays)` — 1 이상 정수만, 아니면 `ValidationError`(`Result`). `TOUCH_INTERVAL_MS` 가 슬라이딩 갱신 간격이고 `needsTouch` 경계 시험이 같이 움직인다. `isExpired` 는 `Invalid Date` 를 **만료로** 본다(fail-closed, 상한이라는 새 임계값은 만들지 않았다).
- **포트**: `SessionRepository`(`add(session)`·`touchIfStale(...)` — **tx 인자 없음**), `SessionLookup`(읽기), `TokenGenerator`·`TokenHasher`(표 없음 → `kind: "none"`). 토큰 형식은 `raw-session-token.ts` 의 `TOKEN_PATTERN` 과 `node-token-generator.ts` 가 짝이다.
- **usecase**: `IssueAnonymousSession`(해시·id 충돌이면 새 토큰·새 id 로 **한 번만** 재시도, 또 충돌하면 `PermanentError`), `ResolveSession`(판별 유니온 `ResolveOutcome`: `malformed`·`miss`·`expired`·`orphan`·`hit`; `Actor` 는 조립부가 만든다), `TouchSession`.
- **어댑터**: `Sha256TokenHasher`(`Bun.CryptoHasher.hash` 정적 호출), `NodeTokenGenerator`. `PgSessionRepository`·`PgUserRepository` 등 Postgres 쪽은 **스텁**이다.
- **DDL**: `migrations/0000_identity.sql`(`user_account`·`session`·`request_key`), `schema.ts`, `classification.ts`(열마다 보호 등급). `migration.test.ts`(통합 5개 — 적용 결과, 재적용 무변경, 유일 위반 23505, CHECK 위반 23514)가 DDL 을 CI `postgres:18` 에서 확인한다.
- **`roles.json`**: `user_account`·`session`·`request_key` 는 api·worker 가 SELECT/INSERT/UPDATE/DELETE, gateway 는 `session` SELECT 만(행렬 정본 `docs/design/10-security.md` §5.1 — 사용자 확정 **가정**).
- **시험 골격**: 아직 안 만든 행위는 `it.todo`/`test.skip` 으로 AC 이름만 붙어 있다(`check-trace` 가 센다). 맞아야 초록인 DDL 가드만 실제 시험이다.

### 4-2. 알아 둘 함정

- **B11-write 는 객체를 따지지 않는다.** `adapter/postgres/` 밖의 `.insert(`·`.update(`·`.delete(` 호출은 전부 위반이다. 그래서 포트 메서드는 `insert` 가 아니라 **`add`**(DV-040), SHA-256 은 `createHash().update()` 가 아니라 `Bun.CryptoHasher.hash`. S2-3 의 HMAC 코덱이 `createHmac().update()` 를 쓰면 같은 이유로 `arch` 가 빨개진다(TD-10 10-1) — `crypto.subtle` 이 출구다.
- **tx 인자.** `UnitOfWork.run` 에는 앰비언트 트랜잭션이 없어, UoW 안에서 쓰는 쓰기 포트 메서드는 `tx` 를 첫 인자로 받아야 한다(DV-038, 스켈레톤의 결정). 지금 S2-1 의 `add`·`touchIfStale` 은 UoW 밖 단문이라 tx 가 없고, tx 가 필요한 S2-3 이후 메서드(`expireNow` 등)에서 DV-038 을 따른다. 이 두 메서드는 UoW 안으로 들어오는 순간 시그니처를 다시 봐야 한다.
- **`request_key.response_body` 의 `jsonb`.** 지금 `schema.ts` 는 Drizzle 내장 `jsonb` 를 쓴다. 이 드라이버 조합에서 내장 `jsonb` 는 이중 직렬화로 객체 대신 JSON 문자열을 저장한다(DV-034, events 에서 이미 겪음). 이 열에 **처음 쓰기 전에** `modules/events/src/adapter/postgres/schema.ts` 의 `jsonbObject`(customType)와 같은 모양으로 바꾸고 `jsonb_typeof(response_body) = 'object'` 시험을 둔다(TD-10 10-12). SQL·저널은 바뀌지 않는다.
- **`bigint` 와 JSON.** `GithubId` 는 `bigint`, `ADMIN_GITHUB_IDS` 는 `readonly number[]`. `bigint` 가 `JSON.stringify` 에 닿으면 `TypeError` — 변환 지점을 한 곳으로 정하고 응답·로그에는 문자열로 싣는다(TD-10 10-5).
- **`kind: "none"` 은 거짓말을 잡지 못한다.** 표를 건드리면서 `none` 으로 선언해도 방향 검사가 면제돼 지나간다. 어댑터가 `schema.ts` 표를 임포트하면 위반으로 내는 대조 검사가 아직 없다(TD-10 10-6, TD-6).
- **DDL 을 바꿀 때**: `0000_identity.sql` 은 불변 → `0001_*.sql` + `_journal.json` + `schema.ts` + `classification.ts`, 그리고 `migration.test.ts` 시험 1·2 의 이력 행 수 `toBe(1)` 도 고친다.
- **H 블록**: `token-hash.ts`·`token-hash.test.ts` 의 `직접 작성(H)` 표기를 지우지 않는다. AI 가 고치면 바뀐 줄 바로 위에 `// AI 수정: <무엇을·왜>` 를 남기고 커밋을 `Authorship: A` 로 표기한다.
- **앱에 연결하기**: `createApiApp`·`ApiPorts`·`apiSchema` 와 worker 명령표를 고친다. 연결하면 `/api/me` 가 `throw` 로 500 이 된다 — 본문이 채워진 뒤에. worker `CliCommand.run` 은 동기 `number` 라 `revoke-sessions`(비동기)를 등록하려면 명령표 타입을 넓혀야 한다(10-3).
- **시그니처를 바꾸면** `index.ts`(공개 이름 목록)와 `apps/*/src/compose` 가 같이 걸린다.

### 4-3. 열린 일의 정본

여기에 옮겨 적지 않는다 — `docs/domains/tech-debt.md` 의 **TD-10**(10-1·10-3·10-4·10-5·10-6~10-12 의 남은 부분)과 TD-6·TD-8. 각 행에 누가·언제까지·닫는 방법·완료 판정이 있다. 특히 첫 쓰기 구현 전에 열리는 것: 10-12(jsonb), 10-1(HMAC), 10-4(조립에서 `SessionPolicy.create` 의 `Err` 를 기동 실패로 올리기).

---

## 5. 검증과 첫 확인 명령

| 목적 | 명령 | 읽는 법 |
|---|---|---|
| 빠른 로컬 확인 | `bun run lint && bun run typecheck && bun run check:classification && bun run check:roles && bun test` | 실패 2건(`arch.test`·`check-purity.test`)은 swc 바인딩 기준선 |
| 경계 | `bun run arch` | 요약이 `cqrs 모듈 N · 위반 0`. 이 호스트에서는 로드 실패할 수 있어 CI 가 정본 |
| 통합(L3) | `TEST_DATABASE_URL=… bun run test:integration` | 루트에서. 경로로 `bun test` 를 부르면 0 개를 돈다 |
| 마이그레이션 불변 | `bun run migration:immutable` | 커밋 대 커밋 비교라 **아직 커밋 안 한 새 파일은 보지 못한다** |
| 설정 시험 | `bun test packages/config` | `env-example.test.ts` E1·E2 |

검증 등급(`.claude/rules/pipeline-verification.md`): L1 컴파일·린트, L2 호스트 자동 시험(외부 의존 없음), L3 대역(컨테이너), L4 실환경. 못 돌린 것(불가)과 안 한 것(미달)을 구분해 적는다 — 이 호스트에서 DB·`arch`·gitleaks 는 "불가"이고 CI 가 대신한다.

**PR 을 열었을 때 사람이 보는 것**: 13잡 초록, `integration` 로그에 `migration.test.ts` 5 pass 와 `grants` 시험 통과, 병합 후에는 마이그레이션 파일이 불변이라 **병합 전**에 확인.

---

## 6. 생각해 볼 질문

1. `FileBackedEnvSource.lookup` 이 `NAME` 이 있으면 `NAME_FILE` 을 읽지 않는 이유와, 그 결과 `bothSet` 이 어떻게 만들어지는가?
2. `field.int({ secret: true })` 를 변수에 담아 넘기면 타입 검사는 통과한다. 이때 어느 코드가 언제 막고, 그 가드를 지우면 비밀은 어디로 나가는가?
3. `roles.json` 에서 스키마의 마지막 표를 빼고 재적용하면 무엇이 회수되고, 확장이 설치된 스키마는 왜 다른가?
4. `kind: "none"` 으로 거짓 선언한 포트를 지금 어느 검사가 잡는가? 없다면 언제 생기는가?
5. `migration.test.ts` 가 `events` 마이그레이션도 적용하는 이유를 `runMigrations` 의 권한 단계와 `roles.json` 으로 설명할 수 있는가?
6. `new NotFoundError()` 와 `new NotFoundError({ message: "없다" })` 의 `JSON.stringify` 결과는 같은가, 같다면 왜 그렇게 만들었는가?
7. `Date` 두 개를 담은 `ValueObject` 가 같은 시각이어도 `equals` 가 `false` 인 이유와 고치는 자리는?
