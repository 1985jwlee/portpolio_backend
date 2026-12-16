# 코드 해설 — S2-4 관리자 허용목록 판정과 RequireAdmin (+ 기술부채 13-4·13-8 ②·10-5 잔여·15-3)

> 코드 블록 해설은 7개(상한 도달): 코드 4파일(`actor.ts`·`config.ts`·`identity-routes.ts`·`guards.ts`)과 시험 5파일에 걸친 변경이라 판단이 들어간 자리만 골랐다.
> 이 문서는 쓰인 시점의 스냅샷이다. 줄번호는 이 변경이 반영된 작업 트리 기준이다.

## TL;DR — 이 변경을 한 문장으로

- 관리자 여부를 DB 가 아니라 설정 `ADMIN_GITHUB_IDS`(GitHub 숫자 ID 목록)로 요청마다 판정하도록 연결했다. 목록에 있는 숫자 ID 는 통과, 없으면 403, 익명은 401, 목록이 비었거나 값이 잘못되면 api 가 기동하지 않는다(종료 코드 78).
- 바뀐 곳: 설정 키 추가(`apps/api/src/config.ts:23`), 목록 → `AdminPolicy` 변환 한 곳(`identity-routes.ts:106`), `RequireAdmin.allows` 구현(`guards.ts:389`), 사람이 쓴 `AdminActor` 의 중복 3필드를 `LoggedInActor` 로 모으는 리팩터링(`actor.ts:62`).
- 같이 닫은 기술부채: 13-8 ②(관리자 행위자가 `AdminPolicy` 를 거쳐 만들어지는 시험), 10-5 잔여(0·빈 목록 거절 시험), 13-4(3필드 중복), 15-3(Z3 되돌림 실측).
- 커밋은 둘로 나눈다. ① `actor.ts` 만(리팩터링, H 블록 수정 기록) ② 나머지 8개 파일(기능).

## 전체 그림

요청이 들어오면 가드 체인이 `SessionGuard`(쿠키로 세션을 찾아 행위자를 만든다) → `AuthorizationGuard`(행위자가 이 경로를 써도 되는지 판정) 순으로 지난다. 관리자 판정은 이 체인의 첫 단계인 `SessionGuard` 가 이미 하고 있었다. `guards.ts:174-180` 이 `admin.isAdmin(user.githubId)` 를 불러 `AdminActor` 를 만들지 `UserActor` 를 만들지 정한다. 문제는 조립 루트가 `AdminPolicy` 에 **빈 집합**을 넘기고 있었다는 것이다. 허용목록이 비어 있으니 관리자가 한 명도 생기지 않았고, `RequireAdmin.allows` 는 던지기만 하는 스텁이었다.

그래서 이번 일은 새 판정 로직을 짜는 것이 아니라 세 가지를 잇는 일이다. ① 설정에서 숫자 ID 목록을 읽고 ② 검증해서 `AdminPolicy` 로 바꾸고 ③ `RequireAdmin` 이 그 결과(`actor.isAdmin`)를 읽는다. 판정 기준이 로그인 이름이 아니라 숫자 ID 인 이유는 GitHub 로그인 이름은 바뀔 수 있고 숫자 ID 는 계정에 붙어 유지되기 때문이다(조사 단계가 GitHub 문서에서 확인: ID 는 "durable", 로그인은 "can change").

## 코드 블록별 해설

### 1. `modules/identity/src/domain/actor.ts:60-103` — `LoggedInActor` (TD 13-4, 사람이 쓴 블록 수정)

- **목적**: `UserActor` 와 `AdminActor` 가 `kind`·`userId`·`githubId`·`displayName` 선언과 대입을 똑같이 갖고 있던 중복을 없앤다. 트리거는 "RequireAdmin 구현 시"라고 부채 표에 적혀 있었다.
- **코드**:
  ```ts
  export abstract class LoggedInActor extends Actor {
  	readonly kind = "user";
  	// userId·githubId·displayName 선언 …
  	protected constructor(props: ActorProps & UserActorFields, isAdmin: boolean) {
  		super(props, isAdmin);
  		// 세 필드 대입 …
  	}
  }
  export class AdminActor extends LoggedInActor {
  	constructor(props: ActorProps & UserActorFields) { super(props, true); }
  }
  ```
- **핵심 개념**: 상속 사슬이 `Actor → LoggedInActor → UserActor / AdminActor` 가 됐다. `LoggedInActor` 는 `isAdmin` 을 정하지 않고 하위 클래스가 `super(props, false|true)` 로 넘긴다. `abstract` 라서 직접 만들 수 없다.
- **한 줄 해설**: `AdminActor` 는 `UserActor` 의 하위가 **아니다**. 계획의 판정 시험이 `AdminActor instanceof UserActor === false` 를 단언한다. 그래서 중간 클래스를 `UserActor` 가 아니라 `Actor` 와 둘 사이에 뒀다. 이것이 설계 기록 DV-044 의 취지("`Actor` 를 직접 상속")를 유지하는 방식이다. `Actor.canEdit`(`actor.ts:44`)이 `this instanceof UserActor` 를 쓰므로 이 관계를 바꾸면 그 줄의 의미가 달라진다(코드만으로 실제 결과를 단정하지는 않았다 — `:43` 이 관리자를 먼저 거른다).
- **의도한 동작**: 동작 불변 리팩터링이다. `actor.ts` 한 파일이고 기존 시험이 그대로 가드한다.
- **사람이 쓴 코드 표기**: `UserActor` 생성자의 H 블록(`super(props, false)`, `:78-80`)은 문자 그대로다. `AdminActor` H 블록에는 `// AI 수정:` 이 둘 달렸다(`:97` 상속 변경, `:99` 선언·대입 삭제). 기존 `직접 작성` 주석은 지우지 않았다. CLAUDE.md §3 이 요구하는 방식이고, 그래서 이 변경은 별도 커밋이다.
- **수정 포인트**: 로그인 행위자에 공통 필드를 더하려면 `LoggedInActor`(`:62-74`) 한 곳만 고친다. `index.ts` 는 건드릴 필요가 없었다.
- **엣지케이스/주의**: `canEdit` 의 관리자 정책(관리자 본인 글 수정 가능 여부, TD 13-1)은 사용자가 이번에 정하지 않기로 했다. `:43` 의 `if (this.isAdmin) return false;` 를 건드리지 않았다.

### 2. `apps/api/src/config.ts:22-23` — `ADMIN_GITHUB_IDS` 키

- **목적**: api 설정 스키마가 이 키를 읽게 한다. 키 정의 자체는 공유 패키지에 이미 있었다(`packages/config/src/schemas/fields.ts:16`, `field.csvInt()`).
- **코드**: `ADMIN_GITHUB_IDS: fields.ADMIN_GITHUB_IDS,`
- **핵심 개념**: 공유 필드는 required(필수)다. 키가 없거나 값이 비면 설정 로드 단계에서 이미 실패한다. 사용자가 고른 Q4=(A)("빈 목록은 기동 실패")는 이 성질을 그대로 쓰고 `packages/config` 를 고치지 않는 선택이다.
- **한 줄 해설**: `csvInt` 는 소수·공백·빈 조각·안전정수 초과를 거절하지만 **0 과 음수는 통과시킨다**(조사 단계가 `parse.ts` 에서 확인). 그래서 다음 블록에서 한 번 더 검증한다.
- **수정 포인트**: 이 키를 optional 로 바꾸거나 기본값을 주면 "빈 목록이면 기동 실패"가 사라진다. 그건 보안 정책 변경이므로 Q4 와 `docs/design/13-incident-response.md` 의 런북을 같이 본다.
- **엣지케이스/주의**: 이 키가 필수가 되어 로컬 `.env` 에 값이 없으면 `bun run dev` 가 78 로 멈춘다. 병합 전에 각자 `.env` 에 본인 숫자 ID 를 먼저 넣어야 한다. 환경변수로 api 를 띄우는 경로는 `dev:api` 하나뿐이다(CI 는 시험 설정 리터럴).

### 3. `apps/api/src/compose/identity-routes.ts:105-128` — `adminPolicyOf` (변환 지점 한 곳)

- **목적**: 설정의 숫자 목록을 `AdminPolicy` 로 바꾸되 잘못된 값은 기동 단계에서 78 로 막는다. 변환은 이 함수 하나이고 `identitySettings`(`:172`)가 부른다.
- **코드**:
  ```ts
  if (ids.length === 0) throw new ExitCodeError(EXIT_CODES.CONFIG, message);
  for (const id of ids) {
  	if (!Number.isSafeInteger(id)) throw new ExitCodeError(EXIT_CODES.CONFIG, message);
  	const githubId = GithubId.from(BigInt(id));
  	if (!githubId.ok) throw new ExitCodeError(EXIT_CODES.CONFIG, message, { cause: githubId.error });
  	values.add(githubId.value.value);
  }
  return new AdminPolicy(values);
  ```
- **핵심 개념**: `GithubId.from` 은 양의 `bigint` 만 받는다(`github-id.ts` 의 `raw > 0n`). 그래서 0·음수는 여기서 `Err` 가 되어 78 이 된다. `githubId.value.value` 는 `Result` 의 값(`GithubId`)의 값(`bigint`)이다. `AdminPolicy.isAdmin` 이 `bigint` 로 집합을 조회하므로 집합에는 `bigint` 를 넣어야 한다(`number` 를 넣으면 조용히 항상 false 가 된다 — C1 변이로 실측).
- **한 줄 해설**: `Number.isSafeInteger` 를 `BigInt(id)` 앞에 둔 이유는 `BigInt(1.5)` 가 `RangeError` 를 던져 종료 코드가 78 이 아니게 되기 때문이다(코드 주석 `:114`). 로더가 소수를 막지만 `identitySettings` 는 시험처럼 로더를 거치지 않고도 호출되므로 이 함수도 스스로 지킨다.
- **한 줄 해설 2**: 오류 메시지에는 키 이름만 싣고 값은 싣지 않는다. 관리자 ID 가 로그에 남지 않게 하려는 것이다.
- **의도한 동작**: 빈 목록·0·음수·소수·안전정수 초과 → 기동 실패(78). 정상 목록 → 불변 복사를 쥔 `AdminPolicy`(`modules/identity/src/service/admin-policy.ts` 가 생성 시점에 복사한다). 이것이 `composeIdentity` 의 `admin: settings.admin`(`:233`)으로 `SessionGuard` 까지 간다.
- **수정 포인트**: 허용 조건(예: ID 상한)을 바꾸려면 이 함수의 `for` 안만 고치고 시험 M1(`identity-routes.test.ts:149`)의 값 목록을 같이 고친다. 계획은 `identitySettings` 안에 풀어 쓰려 했으나 구현이 함수로 뺐다 — 시그니처·종료 코드는 계획과 같다.
- **엣지케이스/주의**: "빈 목록 = 78" 은 이 키에만 적용된다. 다른 역할 정책 키에 자동으로 번지지 않는다(영향분석이 편차 로그에 한 줄 남기라고 했다).

### 4. `apps/api/src/compose/guards.ts:387-391` — `RequireAdmin.allows`

- **목적**: 스텁이던 `allows` 를 구현한다.
- **코드**: `protected override allows(actor: Actor): boolean { return actor.isAdmin; }`
- **핵심 개념**: 거절을 401 로 할지 403 으로 할지는 `RequireAdmin` 이 아니라 기반 `AuthorizationGuard.check`(`:363-378`)가 정한다. `allows` 가 거짓이면 익명은 `LoginRequiredError`(401), 로그인한 사용자는 `ForbiddenError`(403)다. 그래서 `allows` 는 판정 한 줄이면 된다.
- **한 줄 해설**: `allows` 는 1인자로 유지했다. 설계 문서의 `allows(actor, resource)` 2인자 표기는 이 시점에 쓰는 곳이 없어 문서 쪽을 고치기로 했다(문서화 단계 몫). 판정은 세션이 아니라 요청마다 `user.githubId` 로 하므로 권한이 세션에 굳지 않는다(`:174-180`).
- **의도한 동작**: 허용목록 사용자 → 통과 / 목록 밖 로그인 사용자 → 403 `forbidden` / 익명 → 401 `login_required`.
- **엣지케이스/주의**: `GetMe` 코드는 바꾸지 않았다. 허용목록 사용자의 `GET /api/me` 가 `isAdmin: true` 를 돌려주는 것은 `SessionGuard` 가 이미 만든 행위자를 읽기 때문이고, 시험 M7 이 그것을 고정한다.

### 5. `apps/api/test/support/in-memory-sessions.ts:18-30, 133-141` — `fakeUser`·`loginAll`

- **목적**: L2 시험이 실물 `AdminPolicy → ActorFactory → AdminActor` 를 지나게 하려면 "사용자 행이 있는 로그인 세션"을 인메모리 저장소에 만들어야 한다. 기존 대역은 사용자 없는 세션(익명)과 orphan 만 만들었다.
- **핵심 개념**: `apps/*/test` 는 `@pf/identity` 를 임포트할 수 없다(경계 규칙 B13). 그래서 `fakeUser` 는 실제 `User` 가 아니라 `ActorFactory`·`GetMe`·`AdminPolicy` 가 읽는 필드만 가진 구조적 대역이고 `as unknown as User` 로 캐스트한다. 대역이 실물 필드와 어긋나도 컴파일이 못 잡는 것이 약점이다 — 그 구멍을 L3 시험 C1 이 막는다(블록 7).
- **한 줄 해설**: `loginAll(user)` 는 저장된 세션 **전부**를 그 사용자의 로그인 세션으로 바꾼다. 한 저장소에서 두 사용자를 동시에 로그인시킬 수 없다는 뜻이다. 그래서 M3~M7 이 사용자마다 `adminRig()` 를 새로 만든다.
- **수정 포인트**: 한 저장소에서 사용자를 여럿 다루려면 `loginAll` 대신 "마지막에 추가한 세션 하나만 바꾸는" 도우미를 만든다(리뷰 REVIEW-2 의 제안). 아직 안 했고 기술부채에 기록하기로 했다.
- **엣지케이스/주의**: `loginAll` 후 `markOrphans`(`:144-152`)를 부르면 orphan 이 아니라 로그인 세션이 나온다. `#users` 를 지우지 않기 때문이다(REVIEW-1, 리뷰어가 손으로 따라간 결과이고 실행하지 않았다). 지금은 두 도우미를 함께 쓰는 시험이 없어 초록이다.

### 6. `apps/api/test/identity-routes.test.ts:149-180, 432-542` — M1~M7

- **목적**: 판정의 모든 갈래를 L2(인메모리)로 고정한다. 이름 그대로 부채 표로 옮겨 닫힘 근거가 된다.
- **한눈표**:
  | 시험 | 지키는 것 |
  |---|---|
  | M1 (`:149`) | 0·음수·소수가 있으면 78, 정상 목록은 통과 → 10-5 잔여 |
  | M2 (`:172`) | 빈 목록이면 78 → 10-5 잔여 |
  | M3 (`:480`) | 허용목록 ID 사용자가 `RequireAdmin` 을 통과하고 행위자가 관리자 → 13-8 ② |
  | 403 시험 (`:490`) | 목록 밖 사용자 403 |
  | M5 (`:500`) | 같은 `login: "octo"` 라도 ID 가 다르면 403 |
  | M6 (`:515`) | 익명은 401 `login_required` |
  | M7 (`:525`) | `GET /api/me` 가 허용 사용자에게 `isAdmin: true`, 아닌 사용자에게 false |
- **한 줄 해설**: `adminRig()`(`:434`)는 허용목록 `[42]` 로 `composeIdentity` 를 직접 조립한다. 시험 사용자 ID(42·43)가 시험 설정의 90001(`test/support/oauth-config.ts`)과 겹치지 않아, 설정 쪽 목록이 새어 통과하는 오탐이 없다.
- **의도한 동작**: M3 은 대역 `AdminPolicy` 가 아니라 실물을 지난다. 이전에는 `SessionGuard` 안의 연결이 있었지만 허용목록이 비어 있어 한 번도 참 경로를 타지 못했다.
- **엣지케이스/주의**: M5 의 "다른 ID" 실행은 바로 위 403 시험과 같은 입력·같은 단언이다(리뷰 REVIEW-2). 판정이 바뀌면 둘을 함께 고쳐야 한다. 이것은 결함이 아니라 시험 구성 비용이고 기술부채로 기록한다.

### 7. `apps/api/test/integration/auth.test.ts:254-261` — C1 (L3 양성 시험)

- **목적**: 실제 Postgres 에 허용목록 ID 의 사용자 행을 심고 `GET /api/me` 가 `isAdmin: true` 인지 본다. L2 의 `fakeUser` 대역이 숨길 수 있는 어긋남(드라이버가 `bigint` 열을 어떤 타입으로 돌려주는지, 설정 쪽 집합 타입)을 실물로 확인한다.
- **코드**: `seedLoggedIn(T0, adminId)` — 기존 도우미에 `githubId = 4242` 기본값 인자를 더했다.
- **한 줄 해설**: 기본값이 4242 라서 기존 시험은 그대로 동작하고 C1 만 90001 을 넘긴다. 90001 은 일부러 4242 와 다르게 잡았다.
- **의도한 동작**: C1 의 되돌림 실측 셋 — 집합을 빈 것으로 → 빨강(`isAdmin` false) / 집합에 `bigint` 대신 `number` → 빨강 / `schema.ts:28` 의 `mode: "bigint"` 를 `"number"` 로 → 빨강이고 응답은 **500** 이다.
- **엣지케이스/주의**: 마지막 변이가 403 이 아니라 500 인 이유는 `toUser` 가 `GithubId.from` 실패 시 던지기 때문이다. 읽기 쪽 타입 어긋남은 "관리자 전원이 조용히 403"이 아니라 시끄럽게 실패한다. 이 시험은 도달 등급을 L2 에서 L3 로 올린 시험이다. 실행은 시험 DB 를 만들고 지우므로 구현 단계가 돌렸고, 리뷰 단계는 재실행하지 않고 구현자의 신고를 근거로 했다.

기타 변경(해설 생략): `test/support/oauth-config.ts` 에 `ADMIN_GITHUB_IDS: [90001]`, `routes.test.ts` 의 `OAUTH_ENV` 와 `missing` 배열에 키 추가(키가 필수가 되어 로더 시험 네 곳이 깨지므로), 포맷 정리 3파일.

## 바뀐 과정에서 배울 것

처음 계획(02-plan)에서 레드팀 도전 4건(RT-1~4)을 받아 02-plan-r2 로 고쳤다. 구현·리뷰는 한 번에 통과(사이클 1)했으므로 바뀐 것은 계획 쪽이다.

| 도전 | 처분 | 처음 → 나중 |
|---|---|---|
| RT-1 | 수긍 | 관리자 **통과** 사례를 L2 대역(`fakeUser`)으로만 확인 → L3 양성 시험 C1 추가. 도달 등급 L2 → L3, 되돌림 실측 11건 → 14건 |
| RT-3 | 수긍 | 13-4(H 블록 수정)를 기능과 한 구현 단위에 둠 → `actor.ts` 한 파일의 별도 커밋으로 먼저 낸다. 작업 순서도 13-4 단독 초록 확인 후 기능(4 → 7 → 1 → …) |
| RT-2 | 보완 | "필수 키를 넣으면 기존 환경이 깨진다"는 지적 → 코드를 확인하니 환경변수로 api 를 띄우는 경로는 `dev:api` 하나뿐(CI 는 설정 리터럴, 배포 설정은 S8-6 전까지 없음). 대가가 "병합 전 로컬 `.env` 에 ID 를 넣는다"로 좁혀짐. 추천 (A)는 유지 |
| RT-4 | 반박 | 거절 로그가 없다는 지적 → 401·403 은 `onError` 를 거쳐 요청 종료 로그에 warn 으로 이미 남는다(`routes.ts:105`). 관리자 행위 감사는 S6 몫 |

**교훈 셋.**
- 대역 시험이 지나는 경로와 실물이 지나는 경로가 다르면 초록이 안전을 증명하지 못한다. 양성(통과)과 음성(거절)을 둘 다 실물로 한 번씩 보는 시험을 처음부터 계획한다. 이번에는 RT-1 이 그 빈칸을 짚었다.
- 도전을 받을 때는 그 전제를 코드로 확인한 뒤 처분한다. RT-1 은 "조용한 403" 을 우려했지만 코드 확인 결과 실제는 500 이었다. 위험의 모양이 달라도 시험이 필요하다는 결론은 그대로여서 수긍했다. RT-4 는 이미 있는 로그 때문에 반박됐다.
- 리팩터링과 보안 기능은 파일이 겹치지 않으면 처음부터 다른 커밋으로 낸다. 사람이 쓴 코드를 AI 가 고친 증거가 diff 로 남는다.

## "이제 혼자 수정하려면"

**관리자 판정 규칙을 바꿀 때**
- 허용목록 값의 검증 조건: `apps/api/src/compose/identity-routes.ts` 의 `adminPolicyOf`(`:106`). 시험 M1·M2(`apps/api/test/identity-routes.test.ts:149`·`:172`)를 같이 고친다.
- 관리자인지 정하는 한 줄: `guards.ts:179`(`SessionGuard.#withSession`). `RequireAdmin.allows`(`:389`)는 그 결과만 읽는다.
- 응답 코드(401/403): `guards.ts:363-378` 의 `AuthorizationGuard.check`. `allows` 는 불리언만 낸다.
- 허용목록을 바꾸는 방법: `.env` 의 `ADMIN_GITHUB_IDS`(쉼표로 숫자 ID). 재시작해야 반영된다. 비면 기동이 78 로 멈춘다. `.env.example:22` 값은 비워 둔다 — 예시 숫자를 채우면 "견본 복사만으로 기동이 성공하면 안 된다"는 설계(`packages/config/src/sources.ts:35`)를 어긴다.
- 키를 optional 로 바꾸거나 빈 목록을 허용하려면: `fields.ts:16`·`config.ts:23` 과 Q4 결정, 사고 대응 런북(`docs/design/13-incident-response.md:117`)을 먼저 본다.

**행위자 클래스를 바꿀 때**
- 공통 필드는 `actor.ts` `LoggedInActor`(`:62`). 관리자 본인 글 수정 정책(13-1)은 `Actor.canEdit`(`:40`)이고 이번에 정하지 않았다. 건드리기 전에 `docs/domains/tech-debt.md` 의 13-1·13-3 을 읽는다.
- `AdminActor` 를 `UserActor` 의 하위로 바꾸지 않는다. 계획의 판정 시험(`instanceof UserActor === false`)과 DV-044 구조를 깬다.
- H 블록(`직접 작성`)을 고치면 `// AI 수정:` 주석을 같은 자리에 남기고 `Authorship: A` 커밋으로 낸다.

**시험을 더할 때**
- 시험 사용자 ID 는 90001 과 4242(L3 기본)와 겹치지 않게 잡는다.
- 한 저장소에 사용자 여럿이 필요하면 `loginAll`(`in-memory-sessions.ts:133`)이 전체를 덮어쓴다는 점부터 본다.
- 새 판정 시험은 고치기 전 빨강(되돌림)을 실측해 기록한다(TD 14-3 규율).

**확인 명령(L2)**: `bun test apps/api/test`(103 pass), `bun run check`. `bun run arch`·루트 `bun test` 는 이 호스트에서 `SWC_NATIVE_BINDING_CACHE` 환경변수 없이는 swc 바인딩 로드에 실패한다(설계 문서 02 §3 의 알려진 호스트 이슈). L3 는 `TEST_DATABASE_URL` 이 필요하다.

**남은 기록·미확인(코드로 닫지 않고 부채에 기록)**
- REVIEW-1(`markOrphans` 가 `#users` 를 안 지움)·REVIEW-2(M5 가 403 시험과 겹침).
- `.env.example:16` 의 낡은 주석("api 스키마에 없다"). 고칠 때 `packages/config/test/env-example.test.ts`·`scripts/secret-scan/detection.test.ts` 를 포함해 루트 `bun test` 를 다시 돌린다(IMPACT-1).
- M5·M7 의 되돌림 빨강은 개별 시험 이름을 확인하지 못했다(출력이 잘림). C1 은 구현자 신고만 있다. L4(실제 GitHub 왕복)는 하지 않았고, 확인법은 본인 숫자 ID 를 `.env` 에 넣고 `bun run dev` 후 `GET /api/me` 의 `isAdmin` 을 보는 것이다.

## 더 학습하면 좋은 개념

- **fail-closed**: 판정이 불확실하면 막는 쪽으로 실패한다. 빈 목록 → 전원 거절이 아니라 아예 기동 거부까지 간 이유가 사용자 결정 Q4 에 있다.
- **불변 식별자**: 로그인 이름은 바뀔 수 있어 권한 판정 기준으로 쓰지 않는다. 숫자 ID 를 쓴다.
- **구조적 대역(test double)의 한계**: 대역이 실물과 어긋나도 컴파일이 못 잡는다. 그래서 L3 시험을 한 번 둔다.
- **되돌림 실측**: 새 시험은 고치기 전 코드에서 실패해야 시험이다. 통과만으로는 아무것도 지키지 않을 수 있다.
- **확장 → 이행 → 축소(Parallel Change)**: 필수 키를 요구하는 코드보다 환경 값이 먼저 있어야 한다. RT-2 의 근거다.

## 남은 질문

- `RequireAdmin.allows` 가 `actor.isAdmin` 한 줄인데도 로그인 이름이 같은 다른 사용자가 거절되는 것은 코드의 어느 줄 때문인가? (`guards.ts:179`, `admin-policy.ts` 의 `isAdmin`)
- `adminPolicyOf` 에서 `Number.isSafeInteger` 검사를 지우고 `[1.5]` 를 넣으면 어떤 오류가 어떤 종료 코드로 나오는가? M1 은 어떻게 빨강이 되는가?
- 관리자를 전원 제거하는 사고 대응(런북 3단계)이 이제 어떤 결과가 되는가? 이 결정(Q4=A)을 뒤집으려면 어느 파일 셋을 같이 고쳐야 하는가?

---

## 커밋 메시지 (복사해서 바로 사용 가능)

> 기존 커밋 컨벤션을 따름 (`git log` 확인 결과: Conventional Commits 접두사 + 한국어 제목, 본문은 `- ` 개조식, 끝에 `Authorship:` 트레일러와 `Co-Authored-By`). CLAUDE.md §3 에 따라 둘로 나눈다. ① 을 먼저 커밋한다. 시스템 알림이 요구한 `Co-Authored-By` 줄을 붙였다. `Authorship` 값은 사용자가 바꿀 수 있다 — ① 은 사람이 쓴 블록을 AI 가 고친 것이라 A, ② 는 AI 생성이라 G 로 적었고 읽고 고쳤다면 A 로 바꾼다.

**커밋 ①** — 파일: `modules/identity/src/domain/actor.ts` 하나

```
refactor(identity): LoggedInActor 로 로그인 행위자의 3필드 중복을 모은다 (TD-13 13-4)

- Actor 와 UserActor·AdminActor 사이에 추상 LoggedInActor 도입, kind="user"·userId·githubId·displayName 선언과 대입을 한 곳으로 이동
- AdminActor 는 여전히 UserActor 의 하위가 아님 — DV-044 취지 유지, isAdmin 은 하위 클래스가 super 로 전달
- 동작 불변, 13-4 의 트리거가 RequireAdmin 구현이라 기능 커밋 앞에 분리
- 수정한 H 블록: modules/identity/src/domain/actor.ts 의 AdminActor — 상속 대상 변경(Actor → LoggedInActor)과 선언·대입 삭제, 곳마다 `// AI 수정:` 주석 유지
- UserActor 생성자의 H 블록(super(props, false))은 문자 그대로 유지
- 검증: bun test modules/identity/test/unit 290 pass / 4 todo / 0 fail, displayName 대입 제거 변이에서 6 fail 실측 후 원복

Authorship: A

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
```

**커밋 ②** — 파일: `apps/api/src/config.ts`·`apps/api/src/compose/identity-routes.ts`·`apps/api/src/compose/guards.ts`·`apps/api/test/support/oauth-config.ts`·`apps/api/test/support/in-memory-sessions.ts`·`apps/api/test/routes.test.ts`·`apps/api/test/identity-routes.test.ts`·`apps/api/test/integration/auth.test.ts` (`.claude/kb/pipeline-kb.db` 는 제외. 6단계 문서 변경이 생기면 이 커밋에 `docs:` 항목으로 더하거나 별도 커밋으로 낸다)

```
feat(api): ADMIN_GITHUB_IDS 허용목록으로 RequireAdmin 을 구현한다 (S2-4)

- api 설정 스키마에 ADMIN_GITHUB_IDS(공유 필드, required) 연결, 비거나 없으면 기동 실패(종료 코드 78)
- identitySettings 가 adminPolicyOf 로 숫자 ID 를 GithubId 경유 검증해 AdminPolicy 생성, 빈 목록·0·음수·비안전 정수는 78, 메시지에 값 미포함
- composeIdentity 의 빈 집합 AdminPolicy 제거, SessionGuard 가 실제 허용목록으로 관리자 행위자 생성
- RequireAdmin.allows 가 actor.isAdmin 반환 — 허용목록 통과, 로그인 비관리자 403, 익명 401 (기반 AuthorizationGuard 규칙 그대로)
- 숫자 ID 로 판정하므로 로그인 이름이 같아도 ID 가 다르면 거절, 관리자 여부를 DB 에 저장하지 않음
- 시험 M1~M7(L2)·C1(L3 Postgres 양성) 추가, 시험 지원 fakeUser·loginAll·seedLoggedIn(githubId 인자) 보강, 시험 설정 관리자 ID 90001
- 닫힌 부채: TD-13 13-8 ②(M3·C1), TD-10 10-5 S2-4 몫(M1·M2·M3), TD-15 15-3(guards.ts throw 블록 삭제 변이에서 Z3 빨강 실측)
- 검증: bun test apps/api/test 103 pass, 루트 bun test 1313 pass / 6 todo / 0 fail, 통합 23 pass / 0 fail(C1 포함), bun run check 0, bun run arch 위반 0
- 회귀 가드: 되돌림 변이 14건 적용 시 해당 시험 빨강 확인 후 원복(M5·M7 개별 시험 이름은 출력 절단으로 미확인)
- 미검증: L4 실제 GitHub 왕복, 로컬 .env 에 키가 없으면 bun run dev 가 78 로 멈춤(병합 전 ADMIN_GITHUB_IDS 설정 필요)
- 이월: 시험 도우미 정리(markOrphans 의 #users 미삭제, M5 와 403 시험 겹침)는 기술부채로 기록

Authorship: G

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
```
