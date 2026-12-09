# 코드 해설 — S2-2 `GET /api/me` (익명 세션 발급·유지, 쿠키 속성)

> 기준 커밋: `1ae6071` + 미커밋 작업 트리(3단계 r1~r3 결과). 이 문서는 그 시점의 스냅샷이다.
> 블록 해설 7개(상한 안), 시험 파일은 판단이 들어간 곳만 다룬다.

## TL;DR — 이 변경을 한 문장으로

- 브라우저가 `GET /api/me` 를 부르면 서버가 쿠키로 세션을 찾아 쓰고, 없거나 만료·변조됐으면 익명 세션을 새로 발급해 `Set-Cookie` 로 내려주며, 응답은 "내 표시 이름·관리자 여부"를 돌려준다.
- 세션 확보는 `apps/api` 의 `SessionGuard`(`apps/api/src/compose/guards.ts:90`)가 맡고, 1시간 갱신은 **띄우기만 하고 기다리지 않는다**. 갱신 대상이면 같은 토큰으로 쿠키를 다시 내려 7일 슬라이딩을 브라우저에서도 유지한다.
- 삼중 리뷰가 "운영에서 개발 쿠키 값(`sid`·비Secure)으로도 기동된다"를 잡아 `apiSchema` 에 `production_cookie_secure` 규칙을 더했고(`apps/api/src/config.ts:23-32`), 그 규칙의 시험이 부족하다는 재리뷰 지적으로 운영 입력 시험 3개를 더했다(`apps/api/test/routes.test.ts:216`·`:229`·`:247`).

## 전체 그림

요청이 흐르는 길은 한 줄이다: `Elysia 라우트 /api/me` → `SessionGuard.check`(세션 확보) → `handleGetMe`(`GetMe` 실행 + `Set-Cookie` 조립) → 응답. 도메인 규칙(만료·갱신 판정, 토큰 해시)은 S2-1 에서 이미 `modules/identity` 에 있었고 **재사용**했다. 이번에 새로 쓴 것은 (1) 그것들을 요청 하나로 엮는 조립 코드(`apps/api/src/compose/`), (2) "내 정보" 질의 `GetMe` 와 익명 이름 정책, (3) 설정 검증, (4) 가짜·실물 두 저장소에 같은 시나리오를 돌리는 시험이다.

경계 규칙 하나가 구조를 정한다. `apps/*` 의 시험 지원 코드는 `@pf/identity` 를 임포트할 수 없다(B13). 그래서 가드 시나리오 스위트가 `apps/api/test/support/` 에 따로 있고, 가짜 저장소의 타입은 `composeIdentity` 의 인자에서 끌어온다(`in-memory-sessions.ts:8-11`). 조립 코드(`apps/api/src/compose/*`)는 모듈 구현을 임포트해도 된다.

## 코드 블록별 해설

### [apps/api/src/compose/guards.ts] — `SessionGuard.check` 와 `#withSession`

- **목적**: 쿠키 하나를 "행위자(Actor)가 붙은 요청 컨텍스트"로 바꾼다. 어느 결과든 응답할 수 있는 컨텍스트나 오류를 돌려준다.
- **핵심 개념**: `ResolveSession` 은 결과를 `hit`/`malformed`/`miss`/`expired`/`orphan` 5갈래 태그로 돌려준다(`modules/identity/src/usecase/query/resolve-session.ts:27-39`). `orphan` 은 로그인 세션인데 사용자 행이 없는 이상 상태다. 가드는 이 태그를 `switch` 로 나눠 처리한다.
- **코드**: `guards.ts:101-122`
- **한 줄 해설**:
  - `new Bun.CookieMap(header ?? "").get(cookieName)` 는 쿠키 헤더에서 세션 쿠키 하나만 꺼낸다. 사이클 1 의 리뷰 지적(잘못된 인코딩에서 500)은 취합자가 심부름 실행으로 반증해 기각했다(7개 입력 모두 던지지 않음).
  - 쿠키가 없으면 `null` 이 `resolve.execute` 로 그대로 들어가 `malformed` 가 된다. 발급 로그의 `outcome` 은 `cookie === null` 이면 `absent`, 아니면 해석이 말한 이유다(`:120`). 같은 `malformed` 라도 "쿠키가 없었다"와 "쿠키가 깨졌다"를 로그에서 구별하려는 것이다.
  - `hit` 에서 `needsTouch` 가 아니면 쿠키를 내리지 않는다(`:136-138`).
- **의도한 동작**: 부재 계열(`malformed`·`miss`·`expired`·`orphan`)은 `#absent` 가 모드로 다시 가른다 — `required`→401, `optional`→익명 통과, `issue`→새 세션 발급(`:176-190`). `/api/me` 는 `issue` 모드로 연결돼 있다(`identity-routes.ts:127`).
- **수정 포인트**: 새 결과 태그가 `ResolveOutcome` 에 생기면 `switch` 에 `case` 를 더해야 한다. 지금은 모든 태그를 다뤄 TypeScript 가 빠진 가지를 컴파일 오류로 알려준다. 모드를 하나 더하려면 `SessionMode`(`:69`)와 `#absent` 의 `switch` 를 같이 고친다.
- **엣지케이스**: 발급 로그에는 세션 id·토큰·사용자 id 를 싣지 않는다(`:201`). 로그에 무엇을 더할 때도 이 경계를 지킨다.

### [apps/api/src/compose/guards.ts] — `#touchWithoutWaiting` 과 `#renewedCookie`

- **목적**: 1시간이 지난 세션의 `last_seen_at` 갱신(DB 쓰기)을 응답에 얹지 않고, 대신 브라우저 쿠키 수명은 다시 민다.
- **핵심 개념**: *띄우고 기다리지 않기(fire and forget)*. `touch.execute(...)` 가 돌려주는 프로미스를 `await` 하지 않는다. 대신 프로미스에는 반드시 거절 처리기를 단다 — 없으면 DB 풀이 닫힌 뒤의 실패가 "처리되지 않은 거절"로 프로세스를 흔든다.
- **코드**: `guards.ts:145-161`(띄우기), `:164-174`(쿠키 재발송)
- **한 줄 해설**:
  - `.then(onFulfilled, onRejected)` 의 두 인자가 각각 `Err` 결과와 거절(`uow.run` 자체가 던진 경우)을 받는다. 둘 다 `warn` 한 줄만 남기고, 거절 쪽은 `rejection.message` 를 싣지 않는다 — 연결 문자열이 섞일 수 있어서다(`:154`).
  - `#renewedCookie` 는 요청에 실려 온 토큰을 `RawSessionToken.from` 으로 다시 검증해 같은 값으로 `Max-Age` 만 새로 담는다. 토큰을 새로 만들지 않는다.
- **의도한 동작**: 갱신 결과(성공·실패)와 무관하게 `needsTouch` 가 참인 응답에는 쿠키를 다시 내린다(`:140`). 갱신 결과를 응답 시점에 모르기 때문이다.
- **왜 이렇게 했나**: 계획 r2 는 "갱신을 기다려 부르고 `Ok(true)` 일 때만 쿠키를 내린다"였다. 체크포인트 A 에서 사용자가 Q-A3 를 추천(기다림)과 다르게 (B) "설계대로 기다리지 않음"으로 답해 r3 가 위 구조로 바뀌었다. 요청이 DB 쓰기 지연을 떠안지 않는 대신 대가가 둘 있다 — 갱신이 실패해도 쿠키는 나간다(다음 요청이 다시 시도), 쓰기가 느리면 같은 세션의 요청마다 갱신이 쌓일 수 있다(리뷰 IMPACT-6, 상한 없음 — 기록만 됨).
- **수정 포인트**: 갱신을 기다리게 바꾸려면 `#withSession`(`:124`)이 `async` 가 되고 `#renewedCookie` 호출 조건이 "갱신 `Ok(true)`"가 된다. 시험도 A13·A16·C5 가 함께 바뀌므로 설계 결정(F10 §5·§6)부터 확인한다.

### [apps/api/src/compose/identity-routes.ts] + [root.ts] — `identitySettings` · `composeIdentity` · 기동 순서

- **목적**: 설정을 DB 보다 먼저 검증하고, usecase·가드를 한 번에 짓는다.
- **코드**: `identity-routes.ts:55-84`(검증), `:87-131`(조립), `root.ts:138-146`(phase 5 컴포넌트), `root.ts:159`(`composeIdentity` 호출)
- **한 줄 해설**:
  - `identitySettings` 가 `ExitCodeError(EXIT_CODES.CONFIG, …)` 를 던지면 프로세스가 종료 코드 78 로 멈춘다. root 는 이것을 phase 5 에 두어 `dbPool`(phase 10) 보다 앞에서 돈다. 그래서 설정이 틀린 시험(`apps/api/test/routes.test.ts` 의 R1)이 DB 없이 돈다. 메시지에는 키 이름만 싣고 값은 싣지 않는다.
  - `:70-78` 은 "`__Host-` 접두인데 `COOKIE_SECURE=false`" 를 막는다. 브라우저가 이 조합의 쿠키를 거부해 요청마다 새 세션 행이 생기기 때문이다.
  - `:119-120` 의 `new AdminPolicy(new Set())`: 로그인 경로(S2-3)가 없어 관리자 세션이 생길 수 없으니 빈 집합이 fail-closed 다. S2-4 가 채운다.
  - `routes.ts` 의 `identity: () => deps` 는 함수다(`root.ts` 의 `identity:` 항목). Elysia 는 첫 `handle` 뒤에 붙인 경로를 못 찾으므로 라우트는 생성자에서 등록하고, deps 는 기동 뒤 요청 때 꺼낸다.
- **수정 포인트**: 새 설정 키 검증은 `identitySettings` 에 더한다. 새 usecase 를 가드에 붙이려면 `SessionGuardDeps`(`guards.ts:74`)와 `composeIdentity` 의 `guard` 객체를 같이 고친다. 모듈이 새로 공개해야 하는 어댑터는 `modules/identity/package.json` 의 `exports` 에 하위 경로를 더한다(이번에 3개 더함).
- **주의**: `identitySettings` 의 검사(`__Host-` 면 Secure)와 아래 `apiSchema` 의 교차 규칙은 **다른 축**이다. 앞은 `APP_ENV` 와 무관하게 브라우저 거부를 막고, 뒤는 운영에서 보안 설정을 강제한다.

### [apps/api/src/compose/identity-routes.ts] + [routes.ts] — `setCookieHeader` · `handleGetMe` · `AppError` 매핑

- **목적**: 가드가 만든 컨텍스트를 HTTP 응답으로 바꾸고, 던져진 오류를 한 곳에서 HTTP 오류로 바꾼다.
- **코드**: `identity-routes.ts:134-140`, `:143-178`, `:213-232`, `routes.ts:41-64`
- **한 줄 해설**:
  - `setCookieHeader` 는 `Path`·`Max-Age`·`HttpOnly`·`SameSite=Lax` 를 고정 순서로 붙이고 `secure` 일 때만 `Secure` 를 붙인다. `Domain` 은 넣지 않는다 — `__Host-` 접두 규칙이 `Domain` 없음을 요구한다. 발급과 갱신이 이 함수 하나를 쓴다.
  - 쿠키 원문은 `ctx.setCookie.value.reveal()`(`:166`)에서만 꺼낸다. `RawSessionToken` 은 평소 로그·직렬화로 새지 않게 감싼 값이고 `reveal()` 이 유일한 출구다.
  - 응답 본문은 `{ ...me.value, writeLocked: false }` 이다(`:174`). 쓰기 잠금은 S3 가 채울 때까지 `false` 로 고정한다(사용자 결정 Q-A2).
  - `Cache-Control: no-store` 는 세션별 응답이 중간 캐시에 남지 않게 한다.
  - `routes.ts:45-53` 의 `onError` 는 `AppError` 를 받으면 `error.httpStatus`·`error.code` 와 **상태 문구**(`STATUS_CODES[status]`, 영어)만 본문에 싣는다. `error.message`·`details` 는 싣지 않는다.
- **의도한 동작**: `ctx.actor` 가 비어 있으면 연결 실수라 `throw new Error(…)` 한다(`:147-150`). 오류는 던지기만 하고 매핑은 `onError` 한 곳이 한다.
- **수정 포인트 / 한계**: 이 매핑은 4xx 에서 계약 §2 와 다르다 — 언어별 `message`·`details`·`Retry-After` 가 없다(리뷰 IMPACT-2). 지금 이 라우트가 내는 오류는 503 뿐이라 5xx 일반 문구 규칙 안에 있고, 첫 4xx 를 내는 행(S2-4·S2-5)이 채워야 한다. `onError` 를 **먼저** 등록한 뒤 `.use(createIdentityRoutes(...))` 해야 그 라우트의 throw 를 받는다(`routes.ts:37`의 주석, Elysia 1.4.30 실측).
- **수정 포인트**: 응답 필드를 더하면 `handleGetMe` 의 `JSON.stringify` 자리(`:174`)와 `MeView` 를 같이 본다. S2-3 의 `PUT /api/me/profile` 도 `Me` 를 돌려주는데 `writeLocked` 를 붙이는 자리가 이 처리기라 같은 함수를 쓰지 않으면 필드를 빠뜨릴 수 있다(리뷰 IMPACT-3, 기록만 됨).

### [modules/identity/src/usecase/query/get-me.ts] + [service/anonymous-name-policy.ts] — `GetMe`, `nameFor`

- **목적**: 행위자의 표시용 값을 뽑는다. 익명이면 세션 id 로 이름을 만든다.
- **코드**: `get-me.ts:19-42`, `anonymous-name-policy.ts:11-18`
- **한 줄 해설**:
  - `ctx instanceof UserActor || ctx instanceof AdminActor`: `AdminActor` 는 `UserActor` 의 하위 클래스가 아니라서 둘 다 확인해야 한다. 둘 다 응답의 `kind` 는 `"user"` 이고 관리자 여부는 `isAdmin` 으로 구별한다.
  - `MeView.userId` 는 문자열이다. 사용자 행의 `githubId` 는 `bigint` 이고 `JSON.stringify` 는 `bigint` 에서 던지므로, 뷰에 아예 싣지 않는다(U5 가 가드).
  - 익명 뷰는 `userId`·`locale` 키가 **없다**(값이 `undefined` 인 게 아니라 키가 없음). 직렬화된 JSON 에서 키가 사라지게 하려는 것이다.
  - `nameFor` 는 `손님-` + SHA-256(세션 id) 16진 앞 4자다. 같은 세션은 항상 같은 이름이고 저장하지 않는 파생값이다. `Bun.CryptoHasher.hash("sha256", …, "hex")` 정적 호출만 쓴 이유는 `new CryptoHasher().update()` 가 service 경로에서 `check-purity` 의 B11-write 위반이기 때문이다(`anonymous-name-policy.ts:12`).
- **수정 포인트**: 이름 형식을 바꾸면 `DisplayName` 의 규칙(2~20자)을 먼저 확인하고 U1(리터럴 고정 이름)을 같이 고친다. 4자 접미사는 충돌 가능성이 있다 — 표시 이름이지 식별자가 아니라는 것이 전제다.
- **주의**: `GetMeDeps` 는 설계 문서와 달리 `AdminPolicy` 를 받지 않는다(`isAdmin` 은 `Actor` 에 이미 있다). 이 편차는 6단계 문서화 대상이다.

### [apps/api/src/config.ts] + [apps/api/test/routes.test.ts] — `production_cookie_secure` 규칙과 시험 5개

- **목적**: 운영(`APP_ENV=production`)에서 `.env.example` 의 개발 값(`sid`·`COOKIE_SECURE=false`)으로 기동되는 것을 막는다.
- **핵심 개념**: *교차 규칙(cross-field rule)* — 필드 하나씩의 형식이 아니라 필드 조합이 맞는지 보는 검증. `mergeSchemas` 의 셋째 인자가 규칙 배열이고 위반하면 `ConfigError` 의 `details.violations` 에 규칙 `id` 가 담기고 종료 코드는 78 이다.
- **코드**: `config.ts:23-32`
  ```ts
  check: (config) =>
  	config.APP_ENV !== "production" ||
  	(config.COOKIE_SECURE && config.SESSION_COOKIE_NAME.startsWith("__Host-"))
  ```
- **한 줄 해설**: "운영이 아니면 통과, 운영이면 Secure 이면서 `__Host-` 접두일 때만 통과". 필드 오류가 하나라도 있으면 규칙은 돌지 않는다(`packages/config/src/loader.ts:163-165`, 리뷰가 확인) — 그래서 위반 시험은 `DATABASE_URL` 을 넣어 필드 오류를 먼저 없앤다.
- **시험 5개가 각자 겨누는 것** (`routes.test.ts`):

  | 시험 | 입력(운영/개발·이름·Secure) | 이 시험이 잡는 변이 |
  |---|---|---|
  | `:183` | 운영·`sid`·`false` | 규칙 배열 통째 삭제 |
  | `:203` | 개발·`sid`·`false` | 규칙이 개발까지 막는 변이 |
  | `:216` | 운영·`__Host-sid`·`true` | 운영에서 항상 거부(=운영 기동 불능) |
  | `:229` | 운영·`sid`·`true` | `__Host-` 절 삭제 |
  | `:247` | 운영·`__Host-sid`·`false` | Secure 절 삭제 |

- **의도한 동작**: 위반 시험은 `toMatchObject({ violations: ["production_cookie_secure"] })` 를 건다. `toMatchObject` 는 배열 길이까지 맞춰야 하므로 위반 목록이 이 키 하나뿐일 때만 통과한다.
- **수정 포인트**: 규칙을 늘리려면 `config.ts` 의 배열에 항목을 더하고 위 표처럼 **조건마다 하나만 어기는 입력**을 한 시험씩 만든다. 리뷰 REVIEW-3 은 `__Secure-` 접두 쿠키가 `COOKIE_SECURE=false` 로 통과하는 조합을 지적했고 이번엔 닫지 않았다(기록만).
- **함정**: `APP_ENV` 기본값은 `development` 라(`packages/config/src/schemas/base.ts`) 환경 변수를 잊으면 규칙이 꺼진 것처럼 동작한다. `test` 같은 다른 값도 운영으로 보지 않는다.

### [apps/api/test/support/session-guard-scenarios.ts] + [in-memory-sessions.ts] — 같은 시나리오를 가짜·실물에

- **목적**: 인메모리 가짜 저장소(L2)와 실제 Postgres(L3)에 **같은 단언**을 돌려 가짜가 실물과 어긋나는 것을 잡는다.
- **코드**: `session-guard-scenarios.ts:98-193`(C1~C6), `in-memory-sessions.ts:16-103`(가짜 저장소), `:106-120`(가짜 UoW)
- **한 줄 해설**:
  - `sessionGuardScenarios(label, makeEnv)` 는 함수라 단위 시험(가짜)과 통합 시험(`apps/api/test/integration/me.test.ts`)이 환경만 바꿔 호출한다. 한쪽만 빨개지면 가짜가 틀린 것이다.
  - `settleTouch` 훅이 필요한 이유는 가드가 갱신을 기다리지 않기 때문이다(`:23-24`). 가짜는 `Bun.sleep(0)`, 실물은 `last_seen_at` 10ms 폴링(상한 2초)으로 정착을 기다린다. 갱신을 띄운 요청 뒤에 이 훅 없이 다음 단계로 가면 Postgres 쪽이 흔들린다.
  - `markOrphans`(`in-memory-sessions.ts:94-102`)는 저장된 세션 객체를 `Object.create(session, { userId })` 로 감싸 `isAnonymous()` 가 거짓이 되게 만든다. 시험 지원이 `Session` 을 새로 만들 수 없어서 고른 방법이고, `Session` 필드 구조가 바뀌면 조용히 어긋날 수 있다(A15 가 빨개져 드러난다).
  - 가짜의 만료·갱신 판정은 직접 쓰지 않고 `Session` 메서드(`isExpired`·`needsTouch`)에 맡긴다. 경계(`<=`)를 실물 SQL 과 맞추려는 것이다.
- **의도한 동작**: C1 발급, C2 재사용(쿠키 재발송 없음), C3 만료→새 세션, C4 형식 오류→새 세션, C5 갱신 간격 후 같은 토큰 재발송, C6 간격 전엔 재발송 없음.
- **수정 포인트**: 새 가드 동작은 호출 횟수·실패 주입이 필요하면 가짜 전용 시험(`apps/api/test/identity-routes.test.ts`, A8~A16)에, 양쪽에서 관측 가능하면 이 스위트에 둔다. `GuardScenarioEnv`(`:18`)에 필드를 더하면 가짜·Postgres 두 환경 모두 채워야 한다.
- **알려진 구멍**: C5 의 마지막 요청(`:174`)이 **또 하나의 갱신을 띄우고** 정착을 기다리지 않은 채 끝난다(리뷰 REVIEW-2). 지금은 실패로 드러나지 않지만 Postgres 에서 다음 시나리오의 `truncate` 와 경합할 수 있다. 이번엔 닫지 않았다 — 3줄(`env.settleTouch(...)` 한 줄 추가)이다.

나머지 변경은 한 줄씩이다. `ports.ts` 가 `sessions: PgSessionRepository(pool.read)` 를 묶음에 더했고, `modules/identity/src/index.ts` 가 `ActorFactory`·`AdminPolicy`·`AnonymousNamePolicy` 를 공개 이름으로 더했다. `apps/api/test/support/api-harness.ts` 는 운영 쿠키 값을 쓰도록 바뀌었고 `apps/api/test/integration/support.ts` 에 관리 역할 생성 함수가 더해졌으며 `modules/identity/test/integration/session.test.ts:196` 의 S2-2 `test.todo` 는 위치 주석으로 대체됐다.

## 바뀐 과정에서 배울 것

**① 계획 r1 → r2 → r3: 환경 가정은 실측으로 바뀐다.**
- r1·r2 는 "docker 가 없다, `bun run arch` 는 이 호스트에서 안 돈다"를 전제로 L3 는 작성만 하고 arch 는 grep 대체로 적었다. 사용자가 "WSL2 에 docker 가 있다, arch 도 고쳐라"고 알려 r3 이 직접 측정했다. `docker` 는 WSL 에 이미 있었고(29.1.3), arch 는 설치물이 아니라 `@swc/core` 1.16 의 **캐시 디렉토리 ACL 검사**가 원인이었다(`C:\` 루트·프로필·저장소 루트에 다른 주체의 쓰기 권한이 있으면 거부). `SWC_NATIVE_BINDING_CACHE` 를 저장소 밖 D: 폴더로 주어 해소했다.
- 같은 r3 이 사용자 부기 "Windows 에서 55433 으로 접속"도 실측했더니 WSL 의 localhost 전달이 이 호스트에서 안 돼 성립하지 않았다. 컨테이너를 와일드카드 바인드로 재생성하고 WSL IP 로 접속하는 안(Q7 (A))을 새 질문으로 올렸다.
- **교훈**: "불가"를 적기 전에 그 경계를 직접 돌려 좁힌다. r1·r2 의 "불가"는 한 번도 시도하지 않은 결론이었다(`pipeline-verification` 06절이 요구하는 것).

**② 계획 r2 → r3: 설계 문서와 다르게 정했던 결정이 사용자 답으로 원래대로 돌아왔다.**
- r2 는 "갱신을 기다려 부른다"를 추천했고 갱신 쿠키 조건이 `Ok(true)` 였다. 사용자가 (B)를 골라 r3 에서 "기다리지 않음 + `needsTouch` 조건"으로 바뀌었다. 변경안이 놓친 것 두 가지(거절 처리기 필수, 시험에 `settleTouch` 훅)는 r3 계획자가 보강했다.
- **교훈**: 한 결정이 바뀌면 그 결정에 기대 있던 시험 기대값(A11·A13·I5)과 위험(K6·K11)까지 함께 갱신해야 한다. 변경안에 "어느 시험이 바뀌는가"를 적어 두는 것이 값을 한다.

**③ 구현 r1 → r2: 설계가 요구한 규칙을 계획이 놓쳤다 (IMPACT-1).**
- 처음 구현(r1)은 `identitySettings` 로 "`__Host-` 면 Secure 필수"만 검사했다. 설계 F16 §7.2 의 "운영에서 Secure + `__Host-` 접두" 교차 규칙은 계획 문서에서 grep 해도 0건이었다. 영향 분석(리뷰어 중 하나)이 설계와 코드를 대조해 잡았다. 이 행이 쿠키 설정 키 3개를 처음 api 스키마에 넣어 효력을 갖게 했으므로 그 규칙이 처음 필요해진 시점이었다.
- r2 가 규칙을 `apiSchema` 에 더하고 시험 2개를 더했다. 실패 증명은 "규칙 배열 통째 삭제 → 1 fail"뿐이었다.
- **교훈**: 설정 키를 처음 스키마에 넣는 행은 그 키가 걸린 **설계의 교차 규칙 절**(여기선 F16 §7.2)을 체크리스트에 올린다. 필드 정의만 보면 규칙이 빠진다.

**④ 구현 r2 → r3: 시험이 두 조건을 한꺼번에 어기면 한쪽을 지워도 통과한다 (사이클 2의 REVIEW-1).**
- r2 의 위반 시험은 `sid` 와 `COOKIE_SECURE=false` 를 **동시에** 어겼다. 규칙에서 `__Host-` 절을 지워도, Secure 절을 지워도, 운영에서 무조건 거부하게 바꿔도 두 시험 모두 통과한다. 마지막 변이는 운영 기동 불능인데, `apps/` 안에 운영 정상 값이 통과하는지 보는 시험이 0개였다.
- r3 이 입력을 쪼갠 시험 3개를 더했고 변이 3종(M1·M2·M3)을 일시 적용해 각각 자기 시험 하나만 떨어지는 것을 실행으로 확인했다. 원복은 `cmp` 로 바이트 동일을 확인했다.
- **교훈**: 규칙 시험은 "위반 입력 1개 + 통과 입력 1개"가 아니라 **조건 수만큼 한 조건씩 어기는 입력 + 모두 만족하는 입력**이다. 가드의 실패 증명도 "통째 제거"가 아니라 조건별 변이로 한다.
- 번호 주의: 사이클 1 의 `REVIEW-1`(`Bun.CookieMap` 인코딩, 기각)과 사이클 2 의 `REVIEW-1`(위 시험 부족, 수용)은 **다른 발견**이다. 사이클마다 번호가 다시 매겨진다.

## "이제 혼자 수정하려면"

| 바꾸고 싶은 것 | 어디를 보나 | 주의 |
|---|---|---|
| 쿠키 이름·Secure·수명 기본값 | `packages/config/src/schemas/fields.ts:8-11`, `.env.example` | 기본값은 `__Host-sid`·`true`. api 스키마 연결은 `apps/api/src/config.ts:15-18` |
| 운영 설정 교차 규칙 | `apps/api/src/config.ts:23-32` | 바꾸면 `routes.test.ts:183-263` 의 5개를 같이. 조건마다 한 시험씩 |
| 기동 시 설정 검사(종료 78) | `identity-routes.ts:55-84`, `root.ts:138-146` | DB 보다 앞(phase 5)을 유지해야 DB 없이 시험된다 |
| 세션 확보 분기(발급·401·optional) | `guards.ts:101-122`, `#absent` `:176-190` | `ResolveOutcome` 태그를 모두 다뤄야 컴파일된다 |
| 갱신 방식(기다림/띄움) | `guards.ts:136-141`, `:145-161` | 설계 F10 §5·§6, 사용자 결정 Q-A3 (B). 시험 A13·A16·C5·I5 가 같이 바뀐다 |
| `Set-Cookie` 속성 | `identity-routes.ts:134-140` | A1·A2 가 직렬화를 고정한다. `Domain` 을 넣지 않는 것이 `__Host-` 규칙이다 |
| 응답 필드 | `identity-routes.ts:174`, `get-me.ts:6-13` | 키가 없는 것과 `undefined` 는 JSON 에서 다르다. `bigint` 는 싣지 않는다 |
| 익명 이름 규칙 | `anonymous-name-policy.ts:7-18` | U1(리터럴)·`DisplayName` 길이 규칙 |
| 오류 → HTTP 매핑 | `routes.ts:45-53` | 4xx 문구·`details`·`Retry-After` 는 미구현(IMPACT-2). 후속 행이 채운다 |
| 새 가드 시나리오 | `session-guard-scenarios.ts:98-193` | 양쪽에서 관측 가능한 것만. 호출 횟수는 `identity-routes.test.ts` |
| 통합 시험 실행 | `apps/api/test/integration/me.test.ts` | `TEST_DATABASE_URL` 에 WSL IP 필요. 배포판을 다시 띄우면 IP 가 바뀐다 |

시험을 로컬에서 다시 돌릴 때 이 호스트가 요구하는 것: `SWC_NATIVE_BINDING_CACHE`(저장소 밖 D: 폴더), `TEST_DATABASE_URL`(WSL IP 재확인), `PF_PG_DUMP`(`wsl.exe` 접두). 값과 절차는 이 런의 구현 산출물이 있었으나 승격되지 않으므로 `docs/design/02-dev-environment.md` §3 에 옮겨야 한다(문서화 필요 D10·D11).

## 더 학습하면 좋은 개념

- **fire and forget 과 처리되지 않은 거절** — 프로미스를 `await` 하지 않을 때 `.then(_, onRejected)` 가 필수인 이유.
- **교차 규칙과 변이 시험(mutation testing)** — 식의 한 부분을 일부러 깨 시험이 잡는지 확인하는 방법. 이 변경의 M1~M3 가 손으로 한 예다.
- **`__Host-` 쿠키 접두** — `Secure`·`Path=/`·`Domain` 없음을 브라우저가 강제한다.
- **슬라이딩 만료** — 사용할 때마다 만료를 미는 방식. 서버 DB 와 브라우저 쿠키 수명 둘 다 밀어야 성립한다.
- **조립 루트(composition root)** — 의존을 만들고 꽂는 한 곳. `compose/` 폴더의 역할이고 모듈 사이 임포트 경계(B13)가 여기서 풀린다.

## 남은 질문

1. `SessionGuard` 가 `hit` 이고 `needsTouch` 일 때, 갱신 DB 쓰기가 실패해도 `Set-Cookie` 가 나간다. 이때 서버 만료와 브라우저 쿠키 만료가 어긋나는 구간은 얼마나 되고 누가 그것을 닫는가?
2. `routes.test.ts:229` 와 `:247` 의 두 위반 시험을 하나의 시험(`sid`·`false`)으로 합치면 정확히 어떤 변이를 놓치는가? `toMatchObject` 가 배열 길이까지 보는 것은 어떤 거짓 초록을 막는가?
3. 가짜 저장소 `markOrphans` 가 프로토타입 덮어쓰기를 쓰는 대신 `Session` 을 직접 만들 수 있다면(B13 경계가 없다면) 시험이 어떻게 더 단순해지는가?

---

## 커밋 메시지 (복사해서 바로 사용 가능)

> 기존 커밋 컨벤션을 따름 (`git log` 확인 결과: 한국어 제목, Conventional Commits 접두사 + 스코프, 본문 있음, `Authorship:` 트레일러와 `Co-Authored-By` 사용). 사용자가 직접 쓴 코드가 없어 `직접 작성:` 줄은 넣지 않았다. `.claude/kb/pipeline-kb.db` 는 이 변경의 일부가 아니므로 스테이징에서 뺀다.

```
feat(api): GET /api/me 로 익명 세션을 발급·유지하고 운영 쿠키 교차 규칙을 더한다 (S2-2)

- GET /api/me 연결: SessionGuard 가 쿠키 해석 후 hit·부재(401/통과/발급)로 분기, handleGetMe 가 Set-Cookie 조립
- 1시간 갱신은 띄우고 기다리지 않음, 거절 처리기 부착, needsTouch 응답에 같은 토큰으로 쿠키 재전송(사용자 결정 Q-A3 B·Q-A4 A)
- identity: GetMe 와 AnonymousNamePolicy(손님- + SHA-256 앞 4자) 구현, MeView.userId 문자열화, 공개 이름·어댑터 하위 경로 추가
- 기동 순서: identitySettings 를 DB 앞(phase 5)에 두어 수명·__Host- 조합 오류를 종료 코드 78 로 차단
- apiSchema 에 production_cookie_secure 교차 규칙 추가 — 운영에서 sid·비Secure 개발 값으로 기동되던 누락(설계 F16 §7.2) 보완
- routes.ts: AppError 를 상태·코드·상태 문구로만 매핑(message·details 비노출), 4xx 문구·Retry-After 는 후속 행 몫
- 시험: 가짜(L2)·Postgres(L3)에 같은 가드 시나리오 C1~C6, 라우트·단위·통합 시험 추가, 운영 입력 3개로 규칙의 두 조건과 항상-거부 변이를 따로 고정
- 변이 3종(항상 거부·__Host- 절 삭제·Secure 절 삭제) 일시 적용으로 각 시험 하나만 실패함을 확인 후 원복(cmp 동일)
- 시험 환경: Windows 작업 + WSL docker DB, SWC_NATIVE_BINDING_CACHE 를 저장소 밖으로 지정해 bun run arch 복구
- 검증: bun run check 0, bun run arch 위반 0, bun test 1104 pass / 0 fail(마지막 단위 사이클), test:integration 122 pass / 0 fail(구현 r2 시점)
- 미해소 기록: C5 마지막 갱신 미정착, __Secure- 접두 미검사, 일부 api 시험 빨강 증명 없음, 4xx 봉투 편차, 떠 있는 갱신 상한 없음

Authorship: A

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
```
