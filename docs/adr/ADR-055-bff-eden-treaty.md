# ADR-055: Next 를 전면 BFF 로 두고 api 호출에 Eden Treaty 를 쓴다
- 상태: Accepted
- 날짜: 2026-12-24
- 구현: 2026-12-25 에 ①②(api 값 반환·타입 내보내기, web 의 BFF 전달자·Eden 클라이언트)가 코드로 들어갔다(배포 전). ③ nginx 상류 전환은 남았다. 남은 일은 [TD-20](../domains/tech-debt.md)
- 근거: 사용자 결정(2026-12-24) · [spikes/eden-bff-types](../../spikes/eden-bff-types/README.md) · [spikes/eden-bff-next](../../spikes/eden-bff-next/README.md)

## 맥락

지금은 브라우저가 nginx 를 거쳐 api(Elysia)를 직접 부른다(`/api/*` → `api:3001`, 그 밖 → `web:3000`). Next 서버는 api 를 부르지 않는다. 웹이 쓰는 호출은 `GET /api/me`·`POST /api/auth/logout`·`GET /api/auth/github` 이고, 응답 모양은 `apps/web/src/lib/me.ts` 가 손으로 좁힌다.

설계([15-web](../design/features/15-web.md))는 SSR 이 api 를 부르고 브라우저는 상대 경로로 api 를 직접 부르는 모양이었다. 방명록 이후 화면이 아직 없어 지금이 호출 경로를 바꾸기에 싼 시점이다.

목적은 화면 코드의 통신을 단순하게 만드는 것이다. 커스텀 훅이 URL·응답 파싱을 손으로 쓰지 않고 타입이 붙은 함수만 부른다(사용자, 2026-12-24).

## 결정

1. **브라우저의 HTTP 는 모두 Next 를 거친다.** nginx 의 `/api/*` 상류를 `web` 으로 바꾼다. api 는 compose 내부망에서만 닿는다.
2. **web 은 api 를 Eden Treaty 로 부른다.** 브라우저의 커스텀 훅도, 서버 컴포넌트도 같다. 버전은 `@elysiajs/eden` 1.4.9, `elysia` 1.4.34 이상이다. 둘은 함께 올린다. `apps/api` 는 지금 1.4.30 인데 이 버전에는 critical 을 포함한 보안 권고가 있어([GitHub advisories](https://github.com/elysiajs/elysia/security/advisories), 2026-11-24 공개, 1.4.31 에서 패치) 업그레이드를 이 결정의 구현과 따로, 먼저 한다([TD-21](../domains/tech-debt.md)). 하한이 1.4.34 인 까닭: 1.4.33·1.4.34 릴리스가 아직 공개되지 않은 권고의 수정을 담고 있고, 1.4.34 는 1.4.31 이 들여온 Bun 1.5.0 의 500 회귀도 고쳤다. 1.4.34 에 해당하는 공개 권고는 없다(2026-12-25 조회).
3. **공개 REST 계약은 그대로다.** BFF 는 [03](../design/03-api-contract.md) 의 경로·메서드·상태·본문을 바꾸지 않는 Route Handler 하나(`app/api/[...path]`)다. 경로와 본문이 같으므로 브라우저도 api 의 타입을 그대로 쓴다. OAuth 콜백 URI 는 바뀌지 않는다.
4. **서버 컴포넌트는 BFF 를 거치지 않고 Eden 으로 api 를 바로 부른다.**
5. **BFF 는 판정하지 않는다.** 세션·Origin·멱등·속도 제한(앱)·권한 검사는 api 에 남는다. BFF 는 요청을 옮기고 응답을 옮긴다.
6. **WebSocket 은 BFF 를 거치지 않는다.** 브라우저 → nginx → ws-gateway 그대로다([ADR-053](ADR-053-ws-gateway-bun-serve.md)).

```
브라우저 ─ Funnel ─ nginx ─┬─ /api/*, /  → web(Next: BFF 전달자 · 서버 컴포넌트) ─ Eden ─→ api(Elysia)
                           └─ /ws/*      → ws-gateway (S4, 변화 없음)
```

## 설계 상세

### 타입 공유

- `apps/api/package.json` 에 `"exports": { "./app": ... }` 를 열어 앱 타입만 내보내고, `apps/web` 은 devDependencies 에 `@pf/api` 를 둔다. web 은 `import type` 으로만 가져온다.
- 상대 경로 import 는 `tsc -b` 에서 `TS6307` 로 실패한다. 패키지 경로는 통과한다(spike 참고).
- 경계 규칙 **B8** 을 고친다: web → `apps/api` 는 type-only 만 허용. 지금 B8 은 `modules|packages` 만 막아 `apps/api` 값 import 를 잡지 못하므로, 허용을 더하면서 값 import 금지도 함께 넣는다.
- Eden 클라이언트는 둘이다. 브라우저용(`apps/web/src/lib/`, 같은 출처)과 서버용(`apps/web/src/server/`, `API_INTERNAL_URL`). 클라이언트 컴포넌트는 서버용을 가져오지 못하게 한다.
- 화면 코드는 훅을 쓰고 훅은 Eden 함수를 부른다. 결과는 예외가 아니라 `{ data, error, status }` 이며 `Idempotency-Key` 는 호출자가 헤더로 넘긴다.

### api 핸들러

지금 라우트는 `new Response(...)` 를 반환해 Eden 의 `data` 가 `Response` 로만 잡힌다. JSON 을 내는 라우트는 **값을 반환**하고 상태·헤더는 Elysia 의 `status()`·`set` 으로 정한다. 응답 바이트의 계약은 바뀌지 않아야 하며 기존 api 시험이 그 가드다.

`response` 스키마만 붙이고 `Response` 를 계속 반환하는 방법은 쓰지 않는다. 타입은 살지만 본문이 스키마와 어긋나도 컴파일이 통과한다.

`onError` 가 만드는 오류 본문은 타입이 잡히지 않는다. BFF 는 `@pf/protocol` 의 `ErrorBody` 로 읽는다.

### BFF 가 옮기는 것

| 방향 | 옮기는 것 |
|---|---|
| 요청 | `cookie`, `origin`, `referer`, `content-type`, `idempotency-key`, `x-request-id`, 질의 문자열, 본문. 목록에 없는 헤더는 옮기지 않는다 |
| 응답 | 상태, 본문, `set-cookie`(여러 줄 모두), `content-type`, `location`, `cache-control`, `retry-after`, `ratelimit-limit`·`ratelimit-remaining`·`ratelimit-reset`, `idempotency-replayed`, `x-trace-id` |

지켜야 할 것:

- **`content-type` 은 브라우저가 보낸 값을 그대로 넘기고, 없으면 만들지 않는다.** 그래야 api 의 `SchemaGuard` 가 media type 을 검사하는 의미가 남는다.
- **`origin`·`referer`·`idempotency-key` 를 BFF 가 만들어 넣지 않는다.**
- 전달자는 `redirect: "manual"` 로 `302` 를 그대로 돌려준다. 로그인 시작은 지금처럼 `<a href>` 이동이다.
- Eden 클라이언트는 둘 다 `parseDate: false` 로 만든다. 기본값은 ISO 문자열을 `Date` 로 바꿔 계약(문자열)과 타입이 어긋난다.
- 전달자의 api 연결 실패는 잡아서 nginx 의 `@api_unavailable` 과 같은 `503 {"error":{"code":"unavailable",...}}` 를 낸다. 서버용 Eden 은 연결 실패를 `status: 503` 과 `Error` 인 `error.value` 로 준다.
- BFF 의 api 호출 마감은 api 핸들러 제한(10초)보다 길고 nginx `proxy_read_timeout`(30초)보다 짧게 둔다. 구현은 15초이고, 마감 초과도 연결 실패와 같은 `503` 이다. 응답 본문을 읽는 중의 끊김·마감도 `503` 으로 접는다.
- 사용자가 요청을 끊으면 전달자의 api 호출도 취소하고(`request.signal`) 실패 로그는 남기지 않는다. Next 런타임이 이 신호를 실제 연결 끊김에 잇는지는 확인하지 않았다.
- 클라이언트 IP 는 옮기지 않는다(허용 목록에 `x-forwarded-for` 가 없다). IP 별 속도 제한은 nginx 가 한다.

### 서버 컴포넌트

렌더 중에는 `GET /api/me` 를 부르지 않는다. 이 호출은 익명 세션을 발급하는데 서버 컴포넌트는 쿠키를 내려보낼 수 없어, 요청마다 버려지는 세션 행이 생긴다. 로그인 표시는 지금처럼 브라우저가 `/api/me` 로 채운다.

### 설정과 배포

- web 이 `API_INTERNAL_URL`(기본 `http://api:3001`)을 읽는다. 환경 접근은 `@pf/config` 에서만 하므로(**B9**) B8 에서 서버 전용 코드의 `@pf/config` 를 허용한다.
- 로컬 `dev:proxy`, `verify:local`, `live:check` 의 경로 전제를 함께 고친다.
- 순서: ① api 반환값·타입 내보내기(동작 변화 없음) → ② web 의 BFF 전달자(nginx 는 아직 api 직행) → ③ nginx 상류 전환. ③ 은 BFF 전달자가 든 web 이미지가 먼저 떠 있어야 한다. 되돌리기는 nginx 상류를 `api` 로 바꾸는 것이다.

## 대안과 기각 이유

| 대안 | 기각 이유 |
|---|---|
| SSR 만 Next 가 Eden 으로 부르고 브라우저는 api 직행 | 훅이 함수 호출이 되는 효과는 같고 변경이 더 작아 검토에서 제안했으나, 사용자가 전면 BFF 를 택했다 |
| BFF 없이 브라우저가 Eden 으로 api 직행 | 위와 같다. api 가 계속 공개 경로에 남는다 |
| 엔드포인트마다 Route Handler | 타입은 브라우저의 Eden 에서 오므로 얻는 것이 없고, 라우트를 더할 때마다 두 곳을 고친다 |
| Server Actions 로 쓰기 | 기존 계약(JSON media type, `Idempotency-Key`, 상태 코드, `ErrorBody`)을 그대로 낼 수 없다 |
| Elysia 앱을 Next Route Handler 안에 마운트해 BFF 로 | Elysia 앱이 둘이 되고 계약 정본이 갈린다 |
| OpenAPI 생성 클라이언트 · 손으로 쓴 `fetch` | 생성 단계가 늘거나, 지금처럼 타입이 서버와 어긋날 수 있다 |

## 결과 (얻는 것 / 치르는 것)

얻는 것:
- api 의 경로·본문 타입이 바뀌면 web 의 훅과 서버 코드가 컴파일에서 깨진다.
- 화면 코드의 통신이 타입 붙은 함수 호출이 된다. 엔드포인트를 더해도 BFF 는 고치지 않는다.
- api 가 외부 요청을 직접 받지 않고, 브라우저가 보는 진입점이 하나가 된다.

치르는 것:
- 모든 API 요청에 홉 하나와 직렬화 한 번이 더 붙는다. 지연·메모리 영향은 **재지 않았다**.
- `web` 이 멈추면 API 도 멈춘다. 지금은 화면만 멈춘다.
- BFF 전달자는 타입이 없는 코드라 헤더 허용 목록을 시험으로 지켜야 한다.
- web 타입 검사가 api 와 모듈의 타입까지 읽는다.
- `apps/web` 의 "`@pf/protocol` 만" 원칙이 넓어진다(api 타입, 서버 전용 config).

## 위험과 완화

| 위험 | 완화 |
|---|---|
| 헤더를 빠뜨려 CSRF 방어·멱등·세션 갱신이 조용히 달라진다 | 옮기는 헤더를 한 모듈의 허용 목록으로 두고, Origin 불일치·`content-type` 없음·`Set-Cookie` 두 줄을 BFF 경유 시험으로 고정 |
| 서버 코드가 클라이언트 번들에 섞인다 | type-only 규칙(dependency-cruiser)과 `server/` 디렉토리 규칙 |
| nginx 전환과 web 배포 순서가 뒤바뀌어 `404` | 위 ②→③ 순서를 배포 런북에 적는다 |
| Eden 과 Elysia 버전이 어긋나 타입이 `unknown` 이 된다 | 정확한 버전 고정, 함께 올림, 타입 검사가 CI 에서 돈다 |

## 검증 방법

- L1: `tsc -b --noEmit`, `bun run arch`(B8 위반 픽스처 포함).
- L2: 기존 api 시험(응답 계약), BFF 의 헤더 전달 시험. 구조는 [spikes/eden-bff-next](../../spikes/eden-bff-next/README.md) 에서 먼저 확인했다(L3 상당, 흉내 낸 api).
- L3: `verify:local` 로 nginx → web → api 경로에서 로그인·로그아웃·`429`.
- L4: 전환 뒤 `live:check` 와 실제 GitHub 로그인.

## 검증 결과 (2026-12-24)

개발 PC(Windows, Bun 1.5.0)에서 쟀다. 환경·재현·원시 결과는 각 spike 에 있다.

| 확인한 것 | 결과 | 근거 |
|---|---|---|
| 상류 api 가 죽었을 때 | BFF 는 `503 unavailable`, 화면은 마지막 값을 유지하고 새로 열면 비로그인 상태 | [eden-bff-next](../../spikes/eden-bff-next/README.md) |
| 서버 컴포넌트의 날짜 필드, BFF 를 거친 `RateLimit-*` | 문자열, 전달됨 | 같음 |
| 브라우저 커스텀 훅이 함수 호출만으로 조회·쓰기·로그아웃(nginx 없이 web → api) | 동작. 훅·컴포넌트·클라이언트에 `fetch(` 0건, 브라우저의 api 호출은 전부 web 출처 | [eden-bff-next](../../spikes/eden-bff-next/README.md) |
| BFF 전달자를 거친 쿠키 발급·삭제, `429` 와 `Retry-After`, 다른 Origin 거부 | 동작 | 같음 |
| 잘못된 호출이 빌드에서 걸리는가 | 없는 경로를 부르면 `next build` 실패 | 같음 |
| `new Response` 를 반환하는 핸들러의 타입 | `data` 가 `Response` 로만 잡힌다. 값 반환이어야 한다 | [eden-bff-types](../../spikes/eden-bff-types/README.md) |
| 워크스페이스를 넘는 타입 가져오기 | `@pf/api` 의 `exports` 경로는 `tsc -b` 통과, 상대 경로는 `TS6307` | 같음(손으로 확인, 스크립트 없음) |

확인하지 않은 것: 실제 `apps/api`·`apps/web`, 워크스페이스 타입을 읽는 `next build`, nginx 경유, `standalone` 출력, 컨테이너의 Bun 1.4.4, OAuth `302` 의 브라우저 왕복, 지연·번들 크기.

### 구현 뒤 확인 (2026-12-25)

Linux 컨테이너(Bun 1.5.0)에서 `tsc -b`·`arch`·`bun test`·통합 시험이 통과했고, web 이미지는 api 없이 `/api/me` 가 `503 unavailable` 이었다. `verify:local`(Windows + WSL docker)에서 BFF 를 직접 부른 `/api/me` 200, 로그인 시작 302, 같은 Origin 200, 다른 Origin 403, 헤더 이름 일치를 봤다. 위 "확인하지 않은 것" 가운데 실제 `apps/api`·`apps/web` 과 `next build` 는 여기서 확인됐다. nginx 경유, 실제 GitHub 로그인, 지연·메모리는 여전히 확인하지 않았다.

## 실서비스라면

BFF 를 여러 벌 띄우고 api 호출에 회로 차단·재시도 예산을 둔다. 서비스 간 인증(내부망 밖에서 api 에 닿을 수 없게 하는 것 이상)을 더한다.

## 재검토 조건

- `web` 때문에 API 가 멈추는 일이 생기거나, BFF 홉이 목표 p95(AC-013)를 넘기게 하면.
- Next 가 아닌 클라이언트(모바일 등)가 api 를 불러야 하면.
- Elysia 를 바꾸면.

## 관련 ADR

[ADR-004](ADR-004-tech-stack.md)(Bun+Elysia, Next, 공유 타입) · [ADR-053](ADR-053-ws-gateway-bun-serve.md) · [ADR-052](ADR-052-extractable-monolith.md) · [ADR-008](ADR-008-visitor-identity-and-abuse.md)

## 개정 이력

- 2026-12-24: 리뷰 반영. `elysia` 하한을 1.4.34 로 올리고, spike 의 `RateLimit-*` 전달·서버 `parseDate`·조회 실패 화면·상류 장애 `503` 을 고쳐 다시 검증했다.
- 2026-12-24: 작성. 같은 날 브라우저 훅도 Eden 을 쓰기로 고치고, 엔드포인트별 Route Handler 를 전달자 하나로 바꿨다.
