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
| `bun run check` 에 검사 추가 | 루트 `package.json` 의 `check` 문자열 끝에 `&& bun run <검사>` | 지금 `check` 는 `lint && typecheck` 뿐이고 `bun test`·`arch` 는 들어 있지 않다 — 둘은 CI 잡이 따로 돈다 |
| 라이선스 문구 | `README.md` 의 `## 라이선스` 절과 `scripts/check-license.test.ts` 의 허용 목록을 같이 | 한쪽만 고치면 AC-032 시험이 빨개진다 |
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
| 그래프 규칙(B1~B14) 추가·수정 | `.dependency-cruiser.cjs` 의 `forbidden` 배열(규칙 `name` = 위반 ID) | 위반 픽스처(`scripts/fixtures/arch/violating/…`) + `arch.test.ts` 의 기대 줄 + `docs/design/01-repository-structure.md` §5 표 한 줄을 **함께**. 하나라도 빠지면 `arch.test.ts` 의 T4 가 잡는다 |
| 모듈이 어댑터를 노출하는 길 | `B4-deep-compose`, `B6-adapter` | `index.ts` 는 어댑터를 재노출하지 않는다(B6). 조립 루트만 `adapter/` 를 깊은 경로로 임포트 |
| 검사 루트·열거 확장자 | `scripts/arch.ts` 의 `ROOTS`(`apps`·`modules`·`packages`·`scripts`·`test`)와 glob | 루트가 모두 존재해야 한다. 실저장소 검사에서 뺄 경로는 `.dependency-cruiser.cjs` 의 `options.exclude`(열거도 같은 제외를 읽는다) |
| 위반 픽스처가 lint·typecheck 를 깨뜨림 | `biome.json` 의 `!scripts/fixtures`, `scripts/tsconfig.json` 의 `exclude: ["fixtures/**"]` | 의도적 위반 파일이라 **두 곳 모두**에서 빠져야 한다 |
| B11 면제 경로 | `scripts/check-purity.ts` 의 `B11_WRITE_EXEMPT` | DB 를 건드리지 않는 곳의 같은 이름 메서드(`Map.delete`·`cipher.update`)를 **경로로** 막는다 — 면제 경로(testkit 포함)의 실제 DB 쓰기는 자동 가드가 없다 |
| Biome·dependency-cruiser·`@swc/core` 를 올릴 때 | 루트 `package.json`(현재 Biome 2.6.8·dependency-cruiser 18.7.2·`@swc/core` 1.16.22, 전부 정확 고정) | 올린 뒤 포매터 줄바꿈 모양을 다시 열거하는 수단은 없다(TD-3 m-3). `arch.test.ts` T8 과 비공허성 가드가 첫 신호. TS 7.1+ 와 dependency-cruiser 18.8+ 가 호환되면 swc 를 계속 둘지 다시 본다 |
| 포트 종류 선언 | `modules/<m>/port-kinds.json` | `kind` 는 `write`·`read`·`none`. 표를 건드리면 `none` 금지, `tables` 는 `<스키마>.<표>`. **`none` 은 `tables: []` 만**이고 방향 검사(B3)를 면제받는다 |
| 다른 모듈 표를 읽는 포트 | `modules/cqrs-exceptions.json` 에 행(X4 등) | 정본은 `docs/design/phases/00-platform-evolution.md` §2.4 |

`check-purity` 가 구조를 보는 엔진이 된 사정: 정규식은 우회가 사이클마다 새로 나와(Biome 가 긴 인자를 다음 줄로 내리는 모양까지) 결정 자체가 틀렸다고 판정됐고, AST 로 교체됐다(TD-1 닫힘). 그래도 한계는 있다 — 위 구조분해·별칭, 그리고 B11-write 가 **객체를 따지지 않는다**(§4 의 함정).

### 3-5. CI·보안 규칙

| 하고 싶은 일 | 어디를 보나 | 주의 |
|---|---|---|
| 잡·DB 버전·헬스체크·타임아웃 | `.github/workflows/ci.yml`(모든 잡 `timeout-minutes: 15` — 성능 게이트가 아니라 매달림 검출) | `integration` 의 `TEST_DATABASE_URL` 비밀번호는 버려지는 클러스터 값이라 비밀이 아니다 |
| 액션 버전 | `ci.yml`·`.github/actions/setup-bun/action.yml` 의 `uses:` 커밋 SHA 와 뒤 주석 버전 | 입력 이름이 바뀌었는지 그 태그의 `action.yml` 대조 |
| 보안 6규칙 | 일회성 점검이었고 시험으로 남아 있지 않다 | 자동화하려면 별도 작업 |
| `.claude/verification.json` | 파이프라인이 자동으로 돌리는 검증 목록 | `audit`·`migration:immutable`·`test:integration` 이 아직 없다(`.claude/**` 는 런 중 수정 금지라 사람이 한다) |
| 필수 상태 검사 | GitHub 브랜치 보호 | 새 잡(`roles` 등)이 필수 검사에 올라 있는지 사람이 확인 |
| 분류·역할·계약 | `check:classification`(schema.ts 가 있는 모듈의 모든 열이 보호 등급 맵에 있어야 함), `check:roles`, `check:contract-version`, `check:isolated`, `check:migration-isolation` | |

### 3-6. 기동·종료·암호화·로그(`packages/infra`, `modules/observability`)

| 하고 싶은 일 | 어디를 보나 | 주의 |
|---|---|---|
| 종료 grace·종료 코드 | `packages/infra/src/lifecycle/shutdown-coordinator.ts` 의 `DEFAULT_GRACE_MS`, `exit-codes.ts` | grace 는 Compose `stop_grace_period`(30초)보다 짧게. 종료 신호 뒤 `readyz` 503 구간은 `DRAIN_DELAY_MS` 로 서버를 연 채 기다린다 |
| 기동 단계(phase) 추가 | 앱 `compose/` 의 `build()` | 오름차순 시작·내림차순 정지, 같은 phase 는 build 순서 |
| 암호화 키 추가·회전 | `FIELD_KEYS`(JSON `{ active, keys }`), `keyring.ts` | 키는 32바이트 base64(44자), 새 `active` 는 `keys` 안에 있어야 한다 |
| 로그 마스킹 | `modules/observability/src/redactor.ts` 의 `DENY_KEYS`·`VALUE_PATTERNS` | 패턴 순서 유지. 오탐은 목록에 함께 적는다 |
| 계약 패키지 변경 | 그 패키지 `package.json` 버전을 올린 뒤 `bun scripts/check-contract-version.ts --update` | 서식만 바꿔도 내용 해시가 바뀌므로 버전을 올려야 한다. 내용이 바뀌었는데 버전이 안 오른 패키지의 lock 은 `--update` 가 쓰지 않는다(위반을 지우지 않게) |
| 새 모듈의 마이그레이션·분류 | `modules/<m>/migrations/` + `adapter/postgres/classification.ts` + `packages/db/roles.json` | 한정 이름은 자기 스키마만. `scripts/check-migration-isolation.ts` 가 남의 스키마 참조를 막는다 |
| 장애 주입점 추가 | `packages/testkit/src/fault-points.ts` | 운영 모듈이 가진 문자열 사본과 일치하는 시험도 갱신 |
| Postgres 전달의 `NOTIFY` 위치 | `postgres-event-transport.ts` 의 `publish` | 옮기려면 `notify` 호출을 지우고 `ReceiveMessage` 가 쓰게 한다(계획 G-14) |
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
- **`request_key.response_body` 의 `jsonb`.** 지금 `schema.ts` 는 Drizzle 내장 `jsonb` 를 쓴다. 이 드라이버 조합에서 내장 `jsonb` 는 이중 직렬화로 객체 대신 JSON 문자열을 저장한다(DV-034, events 에서 이미 겪음). 이 열에 **처음 쓰기 전에** `modules/events/src/adapter/postgres/schema.ts` 의 `jsonbObject`(customType)와 같은 모양으로 바꾸고(→ 2026-12-07 닫힘: `@pf/db/columns` 의 `jsonbObject` 를 두 모듈이 함께 쓴다 — 이 문서는 12-01 시점 스냅샷이라 아래 서술은 그때 기준이다) `jsonb_typeof(response_body) = 'object'` 시험을 둔다(TD-10 10-12). SQL·저널은 바뀌지 않는다.
- **`bigint` 와 JSON.** `GithubId` 는 `bigint`, `ADMIN_GITHUB_IDS` 는 `readonly number[]`. `bigint` 가 `JSON.stringify` 에 닿으면 `TypeError` — 변환 지점을 한 곳으로 정하고 응답·로그에는 문자열로 싣는다(TD-10 10-5).
- **`kind: "none"` 은 거짓말을 잡지 못한다.** 표를 건드리면서 `none` 으로 선언해도 방향 검사가 면제돼 지나간다. 어댑터가 `schema.ts` 표를 임포트하면 위반으로 내는 대조 검사가 아직 없다(TD-10 10-6, TD-6).
- **DDL 을 바꿀 때**: `0000_identity.sql` 은 불변 → `0001_*.sql` + `_journal.json` + `schema.ts` + `classification.ts`, 그리고 `migration.test.ts` 시험 1·2 의 이력 행 수 `toBe(1)` 도 고친다.
- **H 블록**: `token-hash.ts`·`token-hash.test.ts` 의 `직접 작성(H)` 표기를 지우지 않는다. AI 가 고치면 바뀐 줄 바로 위에 `// AI 수정: <무엇을·왜>` 를 남기고 커밋을 `Authorship: A` 로 표기한다.
- **앱에 연결하기**: `createApiApp`·`ApiPorts`·`apiSchema` 와 worker 명령표를 고친다. 연결하면 `/api/me` 가 `throw` 로 500 이 된다 — 본문이 채워진 뒤에. worker `CliCommand.run` 은 동기 `number` 라 `revoke-sessions`(비동기)를 등록하려면 명령표 타입을 넓혀야 한다(10-3 — 2026-12-07 닫힘: `run` 이 `number | Promise<number>` 를 돌려주고 `runCli` 가 기다린다. 이 문서는 12-01 스냅샷이라 앞 서술은 그때 기준이다).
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

## 6. 앞으로 작성하거나 고칠 때 먼저 할 일 (인계, 현재 기준)

옛 문서들이 "다음에 이걸 하라"고 적어 둔 것 중 **지금도 열려 있는 것**만 남겼다. 이미 닫힌 것(`insert` 개명, `Temporal.Now` 금지, `@pf/kernel` 의존 선언 규약, `check-purity` 의 AST 교체, DV-008 행 깨짐, 관리 역할 compose 실측 등)은 `tech-debt.md` 의 닫힌 항목에 있다. 열린 부채의 담당·기한·완료 판정은 `docs/domains/tech-debt.md` 가 정본이니 아래는 **길잡이**다.

### 6-1. 사용자가 정할 것 (코드가 정하지 못하는 결정)

- **`DisplayName` 의 서식 문자 범위**(리뷰 m1): `modules/identity/src/domain/display-name.ts` 는 `\p{Cc}`(제어문자)만 거부해 RLO(`U+202E`)·ZWSP(`U+200B`) 같은 서식 문자가 통과한다. `/[\p{Cc}\p{Cf}]/u` 로 넓히면 ZWJ 이모지(가족 이모지 등)도 막힌다. 어디까지 막을지는 사용자가 정한다 — 정한 뒤 `display-name.test.ts` 에 경계 시험을 같이.
- **`SESSION_TTL_DAYS` 상한**(J3): `SessionPolicy.create` 는 하한(1 이상 정수)만 검사한다. 1e8일 이하는 사실상 영구 세션이고, 1e12일이면 만료 시각이 `NaN` 이라 요청마다 새 세션이 발급된다(영구 세션은 안 생긴다 — fail-closed). 상한을 둘지는 운영 결정이다.
- **`token-hash.test.ts` 의 `직접 작성 끝` 세 곳 확인**(m2): 닫는 표기를 AI 가 블록 범위를 추정해 달았다(현재 `// 직접 작성(H)` 3개 ↔ `// 직접 작성 끝` 3개). **블록 범위가 맞는지 사용자가 확인해야** CLAUDE.md §3 의 "누가 썼는지" 구분이 맞는다.
- **`pf_gateway_ro` 의 `user_account` 권한**(TD-10 10-11): gateway 가 세션을 해석하게 되기 전에 정한다.
- **`SessionRepository` 의 tx 인자 일관성**: `add`·`touchIfStale` 은 tx 가 없고 이후 메서드는 있다(DV-038 ↔ S2-1). UoW 안으로 들어오는 첫 usecase 가 생기면 그 둘을 어떻게 할지(§4-2).

### 6-2. 다음 구현 전에 열어 볼 것

| 하려는 작업 | 먼저 볼 것 |
|---|---|
| `PgSessionRepository` 구현(S2-1 경계 ④) | 가짜 저장소가 실제 SQL 의미와 맞는지는 **같은 계약 스위트 `sessionStoreContract` 를 실제 Postgres 에서 통과**해야 증명된다(`test/support/`). `bytea` 반환형이 `Uint8Array` 인지(H 후보), `schema.ts` 의 `bytea` customType, 유일 위반(23505) 매핑 → `ConflictError`, 일시 장애 → `TransientError`. 그 전엔 "DB 에 토큰 원문이 없음"이 가짜 저장소 직렬화 검색(L2 근사)뿐이다 |
| 어댑터가 표를 건드리는 모든 구현 | `kind: "none"` 포트의 어댑터가 `schema.ts` 표를 임포트하지 않는지 대조하는 검사를 먼저(TD-6·TD-10 10-6) |
| `request_key` 에 처음 쓰기 | `jsonbObject` 로 교체(TD-10 10-12 — 2026-12-07 닫힘, `@pf/db/columns` 의 것을 쓴다) |
| `HmacOAuthStateCodec`(S2-3) | `.update` 를 피하는 구현(TD-10 10-1) |
| `UpdateProfile`(S2-3) | `Idempotency-Key` 필수인데 멱등 장치(`IdempotencyStore`) 담당 행이 11 plan 에 없다(10-7) |
| 라우트 조립(S2-2) | `Me.writeLocked` 의 출처(10-9), `SessionPolicy.create` 의 `Err` 를 기동 실패로(10-4), `ADMIN_GITHUB_IDS`→`AdminPolicy` 변환 지점 하나(10-5) |
| 새 오류 종류(402·202·422 등) | `AppErrorKind` 는 닫힌 집합이라 추가 = 공개 표면 변경이다(TD-7 7-4) — `APP_ERROR_TABLE` 행·클래스·`index.ts` 열거 시험 + 계약 버전 |
| 오류를 JSON·로그로 내보내기 | 직렬화 경계의 판별은 `kind` 가 아니라 `name`·`code` 다. 오류 JSON 에 `message`·`cause`·`kind` 가 **없고**, 로그의 `err.kind` 는 `modules/observability/src/error-fields.ts` 가 따로 만든다(TD-7 7-5). 설계의 `github_rejected`(502) 는 16 §6.5 순서도와 충돌한다(7-9) |
| 이벤트 payload 의 `Instant` | JSON 왕복 뒤에는 문자열이다. DB `now()` 컬럼과 섞이는 자리에서 변환 지점을 정한다(TD-7 7-6) |
| 설계 문서의 오류 이름·상태 | kernel 표와 기계로 대조하는 장치가 없다(7-10) |
| 새 `ProcessEnvSource` 소비자 | `ProcessEnvSource` 가 공개돼 있어 모듈이 B9(`process.env` 직접 읽기 금지)을 우회할 수 있다 — 조립 루트만 써야 한다. 첫 실제 `main.ts` 가 생기면 B1~B3 시험을 샘플 스키마가 아니라 실제 앱으로 재구성 |
| 종료 코드 78 | compose 의 `restart: unless-stopped` 를 멈추지 못한다 — 설정 오류가 재시작 루프가 되지 않게 배포 쪽(S8-6)에서 다룬다 |
| 마이그레이션 | drizzle-kit 저널 공백 2칸 ↔ Biome 탭 충돌(8-5), 잠금 대기 상한 없음(8-6), `assertUpToDate` 없음(8-2) — 첫 모듈 마이그레이션을 추가하는 사람이 열어 본다 |
| 정규식·AST 한계를 더 줄이기 | `const p = process; p.env.X`·`{ Now } = Temporal`·`const d = Date; d.now()` 는 AST 로도 안 잡힌다. 닫으려면 별칭 추적이 필요하고 그래프 규칙 `B9-process-import` 와 비용이 겹치는지부터 본다 |

### 6-3. 실행·환경 쪽 사람 몫

- 이 호스트에서 `arch` 가 돌아가게 하려면 `SWC_NATIVE_BINDING_CACHE` 설정(§3-4) — 안 되면 CI 가 정본.
- 로컬 DB(L3): `bun run compose:up` → `bun run db:migrate`(종료 0, 78 아님) → 필요하면 `bun run test:integration`. 첫 확인 목록(`dev` 의 `/readyz`·`/healthz`, SIGTERM 시 `readyz` 503 먼저 + phase 역순 정지, postgres 정지 시 `readyz` 503·`healthz` 200, `db:seed` 의 운영 거부)은 한 번에 훑는 용도다.
- 실패 시 먼저 의심할 곳: `infra/compose/init/01-roles.sh`(실제 postgres entrypoint 안에서 도는 셸 — `source`·서브셸의 `set -eu`·`psql` 기본값), CI `integration` 이 빨가면 `PostgresEventTransport` 시험과 `roles.json` 적용 단계.

---

## 7. 코드를 어떻게 쓰면 좋은가 — 패턴·이유·주의

옛 교육 문서의 "코드 블록별 해설"에서 **지금도 코드에 있는 패턴**만 영역별로 모았다. 각 항목은 "무엇을 / 왜 그렇게 / 잘못 쓰면"이다. 줄 번호는 적지 않았으니 파일에서 심볼로 찾는다.

### 7-1. kernel — 오류·값·도메인

- **`Result` 는 메서드 없는 평면 유니온 + 이름공간 함수.** 타입 `Result` 와 값 `Result` 가 같은 이름으로 공존한다(`Result.ok(1)`, 타입은 `Result<number, E>`). 클래스로 만들면 usecase 의 `if (!r.ok) return r;` 조기 반환이 반환 타입이 달라 `TS2322` 가 난다(DV-009). `map` 은 `Err` 를 새로 만들지 않고 받은 것을 그대로 돌려준다. `unwrapOrThrow` 는 시험·조립 루트 전용이다. 비동기(`Promise<Result>`) 합성은 이 파일의 책임이 아니다.
- **오류 매핑은 "전수 레코드".** `APP_ERROR_TABLE` 의 키 타입이 `AppErrorKind` 전체라 새 종류를 추가하면 행을 안 채울 수 없다(tsc 가 막는다). "읽기 전용"과 "조기 반환이 되는가" 같은 **타입 가드는 `@ts-expect-error` 시험으로 걸려 있고 `bun run check`(tsc)에서만 판정된다** — `bun test` 만 돌리면 이 가드는 안 돈다. 수정 전에는 `TS2578`(쓰이지 않은 expect-error)로 실패하는지 확인한다.
- **`kind` 는 인스턴스 필드가 아니라 프로토타입 getter.** 부모 생성자가 도는 동안 자식 클래스의 인스턴스 필드는 아직 초기화 전이므로, 하위 클래스마다 `override get kind()` 한 줄을 둔다. 생성자는 `super` **앞**에서 `new.target.prototype.kind` 로 `code` 를 구해 메시지로 넘긴다(대입한 속성은 열거 가능이라 `message` 유무에 따라 `JSON.stringify` 결과가 갈렸다). 그 결과 `message` 는 비열거라 JSON 에 안 나오고 `kind`·`cause` 도 없다 — 응답·로그에는 변환 함수를 거쳐 싣는다.
- **재시도 여부는 훅으로.** `readonly` 필드는 하위 클래스가 못 바꾸므로 부모가 생성자에서 보호 메서드 `isRetryable(code)` 를 부르고 필요한 하위 클래스만 덮어쓴다(`GithubUpstreamError`). 훅 안에서 인스턴스 필드를 읽지 않는다.
- **`AggregateRoot` 는 `#` 비공개 필드.** `#version`·`#pending` 은 하위 클래스도 직접 못 건드리고 `record(event)` 로만 쌓는다. `pullEvents()` 는 기록 순서대로 돌려주고 비운다. **버전을 언제 올리는지는 이 파일이 정하지 않는다.**
- **`ValueObject.equals` 는 `Object.is`.** `Date`·`Instant`·`Uint8Array` 같은 값은 같은 내용이어도 `false` 다 — 그런 값을 감싸는 값 객체는 `equals` 를 덮어쓴다(`TokenHash` 가 그 예).
- **포트는 "필요하다"는 선언만.** `Clock`·`IdGenerator` 는 주입하고 시험에서는 고정 대역(`FakeClock`·`FakeIdGenerator`)을 넣어 결과를 결정적으로 만든다. `Date.now()`·`crypto.randomUUID()` 를 직접 부르면 `check-purity` B2 가 막는다.

### 7-2. config — 환경변수

- **비밀은 `#value`.** TypeScript `private` 은 컴파일 때만 숨겨 `{...obj}`·`Object.keys`·`structuredClone` 에 잡힌다. `SecretString` 은 ECMAScript `#value` 라 언어가 막고, 꺼내는 길은 `reveal()` 하나다. **센티널 문자열을 소스에 리터럴로 쓰지 않는다** — 시험이 실패할 때 오류 출력이 소스 줄을 찍으며 새기 때문이다. `toContain("***")` 단언이 없으면 훅이 사라져도 `SecretString {}` 로 출력될 뿐 값은 안 새서 시험이 초록으로 남는다.
- **원천은 `lookup(name)` 하나, 결과는 네 갈래**(`absent`·`env`(`bothSet` 포함)·`file` 값·`file` 실패). 순서·빈 값·끝 개행 처리는 원천이, "빈 파일이면 invalid"는 로더가 정한다.
- **오류는 첫 번째에서 멈추지 않고 전부 모은다**(운영자가 한 번에 누락 목록을 보도록). `ConfigError.details` 는 `missing`·`invalid`(이름 + 닫힌 사유 코드)·`violations`(규칙 id) 이고 **입력 값은 어디에도 싣지 않는다.** 사유는 닫힌 코드이고 내부 kind(`field.enum`)가 아니라 `PUBLIC_NAME` 표의 공개 이름을 쓴다.
- **오버로드 순서가 곧 규칙.** 컴파일러는 위에서부터 처음 맞는 것을 고른다 — `secret + optional` 오버로드를 **맨 앞에** 두지 않으면 `SecretString` 이 `string` 으로 추론된다. 타입만으로 안 막히는 성질(옵션을 변수에 담아 넘기면 비밀 기본값 금지가 우회됨)은 `build` 의 **런타임 가드**가 막는다. 오류 문구 시험은 갈래마다 하나씩 대조한다(한쪽만 대조하면 다른 쪽을 되돌려도 초록).
- **`mergeSchemas(a, b, rules?)`** 의 세 번째 인자가 병합 뒤 두 조각의 키를 함께 읽는 규칙이다(예: `APP_ENV` × `COOKIE_SECURE`). 조각을 만들지 않고 필드 객체를 펼쳐 `defineSchema` 에 한 번에 넣으면 **`base` 의 규칙이 조용히 버려진다.**
- **`bunfig.toml` 의 `env = false` 는 최상위여야 한다.** `[test]` 표 안의 `env = false` 는 여전히 `.env` 를 읽는다.
- **종료 코드 시험은 자식 프로세스로.** `boot.test.ts`·`boot-probe.ts` 가 실제 종료 78 을 경계에서 본다. 경로는 `fileURLToPath`.

### 7-3. db — 풀·트랜잭션·마이그레이션·권한

- **공개 타입에 열쇠를 두지 않는다.** `DbPool` 은 `{ read, close }` 뿐이고 진짜 클라이언트와 쓰기 가능한 Drizzle DB 는 모듈 안 `WeakMap` 에 풀 객체를 키로 보관해 `handleOf` 로만 꺼낸다. 소비자가 `pool.read.insert` 를 쓰면 컴파일 에러(`@ts-expect-error` 시험)이고 우회해도 런타임에 메서드가 없다. 가짜 풀은 `{ read, close }` 만 흉내 내면 되지만 `runMigrations`·`run` 은 거절한다 — 버그가 아니라 설계다.
- **`UnitOfWork.run` 의 반환은 `Result<T, E | PermanentError>`.** 예상 가능한 실패는 `Err` 값으로, 예상 못 한 DB 예외는 `PermanentError` 로 감싼다. `fn` 이 `Err` 를 돌려주면 롤백하고(`RollbackSignal`) **재시도 판정보다 먼저** 빠져나간다. `now` 는 `run` 시작에 한 번 고정돼 `fn` 안에서 시간이 흐르지 않는다. 트랜잭션 핸들은 `tx.db`(옛 문서의 `tx.query` 는 틀린 이름).
- **재시도는 옵션이고 순수 함수로 쪼갠다.** `retryDelayMs` 는 `[0,1)` 난수를 인자로 받아 20~50 정수로 바꾼다(양 끝을 L2 로 시험, `Math.random()` 은 1 에 닿지 않으니 51 은 도달 불가). `retryableSqlstate` 는 Drizzle 이 감싼 `cause` 사슬을 깊이 5 까지 따라 `errno`(문자열)를 본다 — `code` 에만 있는 값은 보지 않는다. 초과하면 `TransientError{sqlstate, attempts}`.
- **advisory lock 은 예약한 연결에서만.** 세션 단위 잠금이라 풀에서 아무 연결로 잠그고 풀면 잠금이 새거나 안 풀린다. `client.reserve()` 로 연결 하나를 빼 그 연결에서 잡고 푼다. 이 때문에 풀 연결이 2 미만이면 영구 정지한다.
- **권한은 "회수 먼저, 부여 나중".** `schemaStatements` 가 스키마마다 `PUBLIC`+관리 역할에 `revoke all` 을 먼저 걸고 `USAGE`·표별 `GRANT` 를 준다 — 그래서 반복 적용이 멱등이고, 명세에서 표를 빼면 권한이 걷힌다. 전역 `alter default privileges revoke execute on functions from PUBLIC` 가 **첫 문장**이어야 하고 `in schema` 형태는 전역 기본값에 더해질 뿐 회수하지 못한다. `check:roles` 는 한 방향(Drizzle 표가 명세에 없음)만 본다.
- **Drizzle 은 마이그레이션 SQL 해시를 비교하지 않는다.** 마지막 적용 행의 `created_at` 이 저널 `when` 보다 작은 항목만 실행하므로, 적용된 `.sql` 을 고쳐도 조용히 무시되고 새 항목의 `when` 이 거꾸로 가면 영원히 건너뛴다. 그래서 `check-migration-immutable` 이 CI 에서 지킨다. 이 검사는 `(idx·tag·when)` 접두 일치만 보고 SQL 내용의 의미는 보지 않으며 얕은 checkout 이면 merge-base 가 없어 `fetch-depth: 0` 이 필요하다.
- **"관찰이 위반을 구별한다"를 상시 증명한다.** 통합 시험은 잡 대역(`job-double`)으로 먼저 "위반이 있으면 관찰 수단이 빨강으로 보인다"를 증명한 뒤 정상 경로를 본다 — 대조군이 없는 "안 보인다"는 증거가 아니다. 통합 시험은 패키지 디렉토리가 아니라 **루트**에서 `bun run test:integration` 으로 돌린다(`bunfig.toml` 이 cwd 기준).

### 7-4. 경계 검사 — arch·purity·cqrs

- **규칙 이름이 곧 위반 ID.** `.dependency-cruiser.cjs` 의 `forbidden[].name` 이 출력의 위반 ID 가 되어, 빨강을 본 사람이 `01 §5` 표의 같은 ID 로 곧장 간다. `from.path`·`to.path` 는 정규식이고 괄호 그룹 `$1` 을 to 쪽에서 되받아 "같은 모듈"을 표현한다(`B1-domain`).
- **검사는 대상이 0건이면 실패한다.** 아무것도 안 보고 초록인 가드가 가장 위험하다(비공허성). 새 검사를 만들 때 "대상 0건이면 실패" 시험을 같이 둔다. 의도적 위반 픽스처(`scripts/fixtures/arch/violating/…`)는 lint·typecheck 대상에서 빠져야 한다.
- **`check-purity` 는 AST 순회.** 구조(호출·구조분해·단언 래퍼)를 물으니 텍스트가 아니라 구문 트리를 본다. 줄 번호는 **바이트 기준**으로 보정하며(한글·이모지·CRLF·BOM·셰뱅 시험 묶음), `SWC_NATIVE_BINDING_CACHE` 가 필요한 호스트가 있다. `scanPurity` 는 순수 함수라 입력 텍스트로 시험한다. 새 규칙은 양성·음성 시험 쌍을 같이 두고, 고친 뒤 규칙 한 줄을 지워 시험이 빨개지는지(변이) 본다.
- **`check-cqrs` 는 파일명이 아니라 표로 포트 종류를 정한다.** `modules/<m>/port-kinds.json` 의 선언이 정본이고(쓰기 스키마 `<m>`, 읽기 스키마 `<m>_read`), 선언이 없는 포트는 `B3-undeclared-port` 로 `arch` 를 빨갛게 한다. `kind: "none"` 은 표를 적을 수 없게(`tables: []`) 해서 읽기·쓰기 검사를 피하는 문이 되지 않게 했다. 다른 모듈의 표를 읽어야 하면 `modules/cqrs-exceptions.json` 에 **표마다** 행을 더한다(X4 는 `identity.session` 하나가 아니라 `ResolveSession` 이 `user_account` 도 읽어 두 행).
- **B11-write 는 이름만 본다.** `.update(`·`.delete(` 가 `Map.delete`·`cipher.update` 에도 걸려서 면제 경로 배열(`B11_WRITE_EXEMPT`)을 두었다. 새 면제는 "그 경로가 DB 를 임포트하지 않는가"를 먼저 확인한다 — testkit 처럼 DB 를 임포트하는 면제 경로의 쓰기는 가드가 안 본다.
- **조립만 구현을 고른다(B4-deep-compose·B6·B13).** 모듈 `index.ts` 는 어댑터를 다시 내보내지 않고 `apps/*/src/compose/` 만 `adapter/` 를 깊은 경로로 임포트한다. 조립 밖 앱 코드는 모듈 구현을 임포트할 수 없으니 앱 시험은 `ApiRoot`·`WorkerRoot` 를 경유한다(구현 단위 시험은 모듈 안에).

### 7-5. CI 워크플로

- **보안 규칙 6개**: 액션은 40자 커밋 SHA 로 고정(뒤에 `# v7.0.1` 주석), `permissions: contents: read` 는 파일 최상단 한 곳, `run:` 안에서 `${{ }}` 를 쓰지 않고 `env:` 로 받는다, checkout 은 `persist-credentials: false`, `secrets.*` 0개, `pull_request_target` 안 씀. 액션을 올릴 때는 태그가 아니라 `git ls-remote` 로 확인한 SHA 로 바꾼다. **함정**: 머리말 주석에 `secrets.`·`pull_request_target` 같은 토큰을 쓰면 grep 점검이 주석에 걸려 스스로 무효화된다.
- **`integration` 잡**: `services.postgres`(`postgres:18`) + 헬스체크, `TEST_DATABASE_URL` 하나만 준다(시험이 URL 하나만 받으므로 Testcontainers 를 쓰지 않는다). 시험 안에서 `pg_dump` 가 필요하면 서비스 컨테이너의 것을 `docker exec` 로 쓴다(러너 클라이언트 버전에 기대지 않음).
- **`migration-immutable` 잡**: PR 이벤트에서만 돌고(main push 에서는 skip), `fetch-depth: 0` 으로 이력을 받아 기준을 `origin/$BASE_REF` 로 준다 — PR 체크아웃은 분리 HEAD 라 로컬 `main` 이 없다.
- **`setup-bun` 공용 액션**: `.bun-version` → `~/.bun/install/cache` 캐시(키 = os·arch·`bun.lock` 해시, `restore-keys` 없음) → **캐시 적중과 상관없이** `bun install --frozen-lockfile`. `node_modules` 는 캐시하지 않는다(isolated 링커의 심볼릭 링크 트리라 복원본이 lock 과 어긋나도 설치를 건너뛰면 모른다).

### 7-6. infra·observability·testkit

- **`PostgresEventTransport`**: 이벤트 전달이 **호출자의 트랜잭션 안에서** 일어나게 한다 — 롤백되면 받은 쪽 기록도 같이 사라진다. `publish(envelopes, tx)` 가 같은 `tx` 에서 `pg_notify('inbox_new', consumer)` 를 보낸다. 어댑터는 표를 소유하지 않고 SQL 도 직접 쓰지 않는다(NOTIFY 는 `packages/db` 의 raw 어댑터 쪽). 구독 등록·중복 거부는 메모리·Postgres 가 공통으로 쓴다.
- **`CompositionRoot`**: `phase` 오름차순으로 시작하고, 하나가 실패하면 **이미 시작한 것만** 역순으로 정리(`START_FAILURE_STOP_MS` 5초 안에)한 뒤 **원래 실패를 그대로 던진다.** `stop` 은 역순이고 하나가 실패해도 나머지를 계속 정지한다. 새 컴포넌트는 앱 `compose/` 의 `build()` 에 phase 와 함께 등록한다. 종료 시험은 `exit` 을 가짜로 주입하므로 실제 `process.exit`·SIGTERM 전달은 사람이 한 번 본다.
- **필드 암호화**: 봉투 형식은 `v1.<keyId>.<base64url(iv ‖ 암호문 ‖ tag)>`, AES-256-GCM, iv 는 호출마다 새로 뽑고 **AAD 로 암호문을 행·컬럼에 묶는다**(다른 행에 복사해도 복호화 실패). 복호화는 봉투의 `keyId` 키를 쓴다. `rewrap` 의 봉투 단락은 복호화 없이 형식만 본다(검증은 `decrypt` 몫). 오류는 평문·키를 싣지 않는다. 키링 형식 검증은 `keyring.ts`.
- **`Redactor` 는 2차선.** 1차선은 애초에 로그에 넘기지 않는 것이다. 키 거부목록(대소문자 무시, 키 이름 **전체 일치**)과 값 패턴(연결 문자열·Bearer·긴 토큰·IPv6·IPv4 — **순서에 의미**, 긴 것을 잡는 패턴이 앞)을 `[redacted]` 로 바꾼다. 순환 참조는 `[circular]`. 알려진 오탐: `a::b`·`::`·`ver 1.2.3.4` 도 IP 로 보고 치환(놓치는 쪽이 아니라 더 가리는 쪽).
- **계약 lock**: 대상(`modules/*-contract`·kernel·protocol) 각각의 `contract.lock.json` 에 `{version, hash}` 가 있고 `src/**/*.ts`·`golden/**/*.json` 의 sha256 과 비교한다. 해시는 소스 바이트라 주석·서식만 바꿔도 버전을 올려야 한다. 마이그레이션 격리 검사는 한정하지 않은 이름·동적 SQL 을 못 보고 `x.id` 별칭을 한정 이름으로 오인하는 오탐이 있다(파일 상단 주석에 한계).
- **testkit 은 제품 소스로 취급된다.** `TestDb` 는 환경변수를 읽지 않고 **URL 을 생성자 인자로** 받는다(B9-env). 도구는 `FakeClock`·`FakeIdGenerator`(정렬 가능한 id)·`FaultInjector`+`FAULT_POINTS`(이름 붙은 장애 주입점, 게이트로 순서 제어)·`TestDb`(시험마다 새 스키마)·하니스·kernel 포트 대역이다.

### 7-7. identity — 이 모듈의 쓰는 법

- **`RawSessionToken`**: `ValueObject` 를 상속하지 않고 `#value` 를 비공개로 두며 `toString`·`toJSON` 은 `***`, 꺼내는 길은 `reveal()` 하나다. 형식 `/^[A-Za-z0-9_-]{43}$/`(32바이트 base64url), 오류 `details` 에 입력 원문을 싣지 않는다. 쿠키 값을 직렬화하는 순간에만 `reveal()`.
- **만료 판정은 fail-closed.** `isExpired` 는 `!(expiresAt > now)` 이다. 처음 `<=` 였을 때 `ttlDays=1e12` 가 `Invalid Date` 를 만들면 `NaN <= now` 가 false 라 영원히 만료되지 않는 세션이 됐다. 상한이라는 새 임계값을 만들지 않고 판정만 NaN 을 만료로 본다.
- **`DisplayName.create`** 의 오류 `details.rule` 은 `type`·`control`·`edge-space`·`repeated-space`·`length`, 입력 원문은 싣지 않는다.
- **`ResolveSession`** 은 형식이 틀리면 저장소를 부르지 않고 `malformed`, 그 외 `miss`·`expired`·`orphan`(로그인 세션인데 사용자 행 없음)·`hit{session, user, needsTouch}`. 결과 값이 F10 §5 지표 라벨의 근거이고 로그·지표는 가드(S2-2)가 낸다. 갱신(`TouchSession`)은 조회와 분리돼 있다.
- **`IssueAnonymousSession`**: `add` 가 `ConflictError` 면 새 토큰·새 id 로 **한 번만** 재시도하고 또 충돌하면 `PermanentError`(cause 에 `ConflictError`). `captureAppError` 가 `AppError` 만 `Result` 로 바꾸고 나머지 예외는 그대로 던진다.
- **토큰 어댑터**: 해시는 `Bun.CryptoHasher.hash` 일회 호출(32바이트, B11-write 회피), 생성은 `crypto.getRandomValues` 32바이트 base64url 43자(`TOKEN_PATTERN` 과 짝).
- **DDL 은 한 번에 맞게.** 마이그레이션은 병합 후 고정이라 사용자가 "정본 DDL 그대로 확정"을 명시로 승인했다. `session.user_id` 는 NULL 허용(NULL 이면 익명 세션). `UNIQUE`·FK·CHECK·인덱스는 SQL 이 정본이라 `schema.ts` 에 옮기지 않는다. `bytea` 는 drizzle-orm 0.45.4 에 내장 빌더가 없어 값을 그대로 통과시키는 `customType` 을 만들었다. 새 DDL 시험은 `modules/events/test/integration/support.ts` 를 복사한 `support.ts`(첫 줄 주석만 다름)를 쓰고, 시험마다 새 DB 를 만들어 상태를 공유하지 않는다. 오류 판별은 메시지 문구가 아니라 SQLSTATE(`23505`·`23514`)와 제약 이름(`session_token_hash_unique`·`request_key_status_check`).
- **조립부는 파일로만 두기도 한다.** `apps/api/src/compose/guards.ts`·`identity-routes.ts`·worker 의 `revoke-sessions.ts` 는 앱에 연결하지 않았다 — 연결하면 `/api/me` 가 404 에서 `throw` 500 으로 바뀌고 필요한 설정이 없으면 기동이 실패한다. 본문을 채운 뒤에 연결한다.

### 7-8. 시험을 쓸 때

- **`describe` 이름이 추적표 `시험` 칸의 이름이다**(`docs/traceability.md`). AC 이름을 바꾸면 `check-trace` 가 잡는다. 아직 못 쓴 행위는 `it.todo`/`test.skip` 으로 AC 이름만 붙여 두면 CI 가 초록으로 남는다(표시 시험).
- **읽기만 하는 시험은 외부를 건드리지 않는다**(쓰기·네트워크·시계·서브프로세스 없음 → L2). 외부 의존이 있으면 L3 이고 `integration/` 아래에 둔다.
- **"고치기 전에는 실패한다"를 본다.** 단언을 되돌려 빨강을 확인하고, 부분 문자열 단언은 입력 표로 먼저 돌려 본다. 가드를 만들면서 훅·검사를 지워 보는 변이로 시험의 감도를 증명한다.
- **시험 이름·주석에 센티널·비밀 리터럴을 쓰지 않는다**, 경로는 `fileURLToPath`, 시각은 `FakeClock`, id 는 `FakeIdGenerator`.

---

## 8. 더 학습하면 좋은 개념

- **TypeScript**: project references/`tsc -b`(TS6310 의 배경), `types` 자동 포함(TS 5.x 는 `@types` 를 전부, 6 이상은 빈 목록), 판별 유니온, `satisfies` 대 타입 주석, `new.target`, 오버로드와 `NoInfer`, 구조적 타입 시스템, `#private` 대 TS `private`.
- **Bun·환경**: `.env` 자동 로드와 `--env-file`, gitignore 의 순서 규칙(뒤가 앞을 이김), `sysexits` `EX_CONFIG`(78), Docker secrets 의 `_FILE` 관례(공식 postgres 이미지는 `NAME`·`NAME_FILE` 동시 지정을 오류로 보지만 이 저장소는 `NAME` 우선 + 경고 — 규약이 다르다는 사실만 기억).
- **Postgres**: 트랜잭션 로컬 설정(`set_config(…, true)` 대 `SET LOCAL`), advisory lock(세션 단위라 같은 연결에서 풀어야 함), 카탈로그 질의(`pg_namespace`·`pg_depend`·`pg_extension`)로 "누구 것인가" 판별, SQLSTATE(`23505` 유일·`23514` CHECK·`40001`/`40P01` 재시도 — 메시지 문구보다 안정적), `jsonb` 이중 직렬화(ORM 과 드라이버가 둘 다 JSON 화하면 객체가 문자열 스칼라가 된다, DV-034), `aclitem` 텍스트 모양(`피부여자=권한/부여자`, PUBLIC 은 피부여자 빈 문자열).
- **구조**: 포트와 어댑터(헥사고날), CQRS 포트 분리와 B3, `UnitOfWork` 와 tx 전달(암묵 전역이 아니라 인자로), `AsyncLocalStorage`(비동기 사슬을 따라가는 저장소 — 중첩 판정), Result 패턴.
- **검사·시험**: 텍스트 매칭 대 AST(구조를 물으면 AST), 비공허성(vacuity) 가드(대상을 하나도 안 봤으면 실패), 정규식의 전방 탐색·이차 복잡도, 변이 검증(규칙을 하나씩 지워 시험이 빨개지는지), **대조군이 있는 시험**("안 보인다"를 증명하려면 "보이는 경우"가 같은 방법으로 보임을 먼저 증명 — `.env` 차단 D1·D2, 관찰 수단이 위반을 구별함을 상시 증명), 회귀 시험의 방향("통과한다"가 아니라 "고치기 전에는 실패한다"), 시험 등급 L1~L4(`.claude/agent-rules/pipeline-verification/01-grades.md`), 마이그레이션 불변성.

---

## 9. 생각해 볼 질문

1. `FileBackedEnvSource.lookup` 이 `NAME` 이 있으면 `NAME_FILE` 을 읽지 않는 이유와, 그 결과 `bothSet` 이 어떻게 만들어지는가?
2. `field.int({ secret: true })` 를 변수에 담아 넘기면 타입 검사는 통과한다. 이때 어느 코드가 언제 막고, 그 가드를 지우면 비밀은 어디로 나가는가?
3. `roles.json` 에서 스키마의 마지막 표를 빼고 재적용하면 무엇이 회수되고, 확장이 설치된 스키마는 왜 다른가?
4. `kind: "none"` 으로 거짓 선언한 포트를 지금 어느 검사가 잡는가? 없다면 언제 생기는가?
5. `migration.test.ts` 가 `events` 마이그레이션도 적용하는 이유를 `runMigrations` 의 권한 단계와 `roles.json` 으로 설명할 수 있는가?
6. `new NotFoundError()` 와 `new NotFoundError({ message: "없다" })` 의 `JSON.stringify` 결과는 같은가, 같다면 왜 그렇게 만들었는가?
7. `Date` 두 개를 담은 `ValueObject` 가 같은 시각이어도 `equals` 가 `false` 인 이유와 고치는 자리는?
8. `validatePoolSize` 를 `withMigrationLock` 안으로 옮기면 무엇이 달라지는가? (잠금을 쥔 뒤에 거절하게 되고, 이미 연결 하나를 예약했다.)
9. 새 모듈의 저널에 `when` 이 앞 항목과 같은 항목을 넣으면 `db:migrate` 와 `migration:immutable` 은 각각 어떻게 반응하는가?
10. 누군가 루트 `bunfig.toml` 에 `[test] preload` 를 넣으면 어느 시험이 왜 빨개지고, 고치는 올바른 방향은 무엇인가?
11. 새 앱 `apps/<이름>` 을 더할 때 `biome.json` 허용 목록·`references`·`package.json` 중 하나를 빠뜨리면 `bun run check` 는 실패하는가, 조용히 통과하는가?
12. `check-purity` 를 AST 로 바꿔도 `const p = process; p.env.X` 가 안 잡힌다. 닫으려면 무엇이 더 필요하고, 그 비용이 그래프 규칙 `B9-process-import` 와 겹치는가?
13. 테스트 도구(`testkit`)의 실제 DB 쓰기를 B11 이 못 본다(면제 경로) — 그 대가를 어떤 장치(별도 경로 규칙, 리뷰 체크)로 메울 것인가?
14. **인계**는 왜 목록이 아니라 규칙으로 써야 하는가? 이 저장소의 어떤 사건이 그 근거인가? (§2 의 `audit-writer.test.ts` 사례)
15. 첫 영향분석(P-1)과 재분석(P-3)은 각각 "무엇을 놓쳤는가"가 어떻게 다른가? 되돌릴 수 있는가가 사용자의 선택(재계획 대 인계)을 어떻게 갈랐는가?
