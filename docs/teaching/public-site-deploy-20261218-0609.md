# 코드 해설 — 로그인 가능한 최소 공개 사이트 (apps/web · nginx · 운영 compose · GHCR 빌드)

> 기준 상태: 3단계 r2(로그아웃 JSON 헤더 외 4건 반영) 직후, 아직 커밋 전의 작업 트리. 스냅샷이다 — 이후 코드가 바뀌어도 이 문서는 고치지 않는다.
> 못 돌린 것: 이 호스트에 docker·gitleaks·trivy 가 없어 이미지 빌드·`compose config`·`nginx -t`·Trivy·GHCR 푸시는 실행된 적이 없다. PR 의 `ci`·`build` 초록(V7·V8)과 서버 실환경(L4)이 남아 있다.

## TL;DR — 이 변경을 한 문장으로

- `apps/web`(Next 셸)이 같은 출처 `/api/me`·`/api/auth/*` 로 로그인·로그아웃하고, nginx 가 `/api`→api · `/`→web 으로 갈라 주며, 서버는 소스 없이 `compose.live.yaml`·nginx 설정·`.env` 만으로 GHCR 이미지를 pull 해 띄우는 구조를 저장소에 넣었다. 서버(api) 코드 변경은 0 이다.
- 이 변경은 두 번 고쳐 쓰였다. 계획은 레드팀 6건(nginx 상류 재해석·자원 상한·CI 권한·이미지 스캔·로그 회전·digest 고정)으로 r2 가 됐고, 구현은 "로그아웃이 항상 400" 결함 등 5건으로 r2 가 됐다. "바뀐 과정에서 배울 것"에 있다.
- 바로 손댈 곳은 맨 아래 "이제 혼자 수정하려면" 이다.

## 전체 그림

브라우저는 공개 주소 하나(`https://qd.tail91f132.ts.net`)만 본다. Tailscale Funnel 이 TLS 를 끝내고 서버의 `127.0.0.1:28080`(nginx)으로 평문을 넘긴다. nginx 는 경로로 갈라 `/api/*` 는 api 컨테이너(3001), 나머지는 web 컨테이너(3000)로 보낸다. 같은 출처이므로 쿠키(`__Host-sid`, Secure·HttpOnly·SameSite=Lax)가 별도 CORS 설정 없이 `/api/me` 에 실린다.

이미지는 둘이다. `pf-server`(api·worker·마이그레이션이 같은 이미지, 실행 명령만 다르다)와 `pf-web`. GitHub Actions `build.yml` 이 둘을 빌드·검사하고 **main 에서만** GHCR 에 올린다. 서버 교체(배포)는 자동이 아니다 — 사람이 `.env` 의 `PF_IMAGE_TAG` 를 바꿔 pull 한다(요구사항 A1: 자동 배포만 제외).

환경파일 규약도 바뀌었다. 개발은 `.env.dev`, 운영은 서버에만 있는 `.env` 다(A5: 기존 OAuth App=운영, 새 App=개발, HMAC 공유). 이 저장소 루트의 `bunfig.toml` 이 `env = false` 라 `.env` 를 자동으로 읽지 않으므로, 개발 스크립트 7개가 `--env-file=.env.dev` 를 명시한다(`package.json` 의 `db:*`·`dev:*`·`worker`·`compose:*`).

## 코드 블록별 해설

### apps/web/src/lib/me.ts — `logoutInit()` (r2 의 핵심 수정)

- **목적**: 로그아웃 요청을 api 가 받아 주는 모양으로 만든다.
- **핵심 개념**: api 의 `SchemaGuard` 는 쓰기 메서드(POST 포함)에서 `Idempotency-Key` 요구 여부와 무관하게 `Content-Type` 이 `application/json` 인지 먼저 본다(`apps/api/src/compose/guards.ts:337-341`). 로그아웃 체인은 `[Origin, Session(optional), SchemaGuard(false)]` 이다(`apps/api/src/compose/identity-routes.ts:285-289`). `false` 는 "멱등 키는 면제"일 뿐 JSON 검사는 한다.
- **코드**: `me.ts:28-35`
  ```ts
  return { method: "POST", credentials: "same-origin",
           headers: { "content-type": "application/json" }, body: "{}" };
  ```
- **한 줄 해설**: r1 의 `fetch` 는 `method`·`credentials` 만 보냈다. 브라우저는 본문 없는 POST 에 `Content-Type` 을 붙이지 않으므로 api 가 400 을 냈다(기존 시험 S11 이 "헤더 없음 = 400"을 계약으로 고정, `apps/api/test/identity-routes.test.ts:861`). `body: "{}"` 는 api 가 읽지 않지만 본문 없는 JSON 요청을 중간 장비가 이상하게 다루지 않게 하려는 것이다.
- **의도한 동작**: `auth-menu.tsx:49` 가 `fetch("/api/auth/logout", logoutInit())` 로 부른다. 200 이나 401(이미 로그아웃)이면 `/api/me` 를 다시 조회해 손님 상태로 돌아간다(`auth-menu.tsx:51-55`).
- **수정 포인트**: 요청 모양은 `me.ts` 의 이 함수만 본다. 요청을 순수 함수로 뗀 이유는 L2 시험(`me.test.ts:9-18`)이 닿게 하려는 것이다 — 컴포넌트 안에 인라인으로 두면 자동 시험이 닿지 않는다.
- **주의**: `me.test.ts` 는 `logoutInit` 의 모양만 지킨다. `auth-menu.tsx` 가 실제로 `logoutInit` 을 부르는 배선은 시험이 지키지 않는다(리뷰가 남긴 한계). 컴포넌트가 다시 인라인 `fetch` 로 돌아가면 `bun test` 는 초록인 채 로그아웃이 깨진다.

### apps/web/src/proxy.ts · lib/csp.ts · app/layout.tsx — 요청별 nonce CSP

- **목적**: `unsafe-inline` 없이 Next 가 삽입하는 스크립트를 허용한다.
- **핵심 개념**: nonce 는 요청마다 새로 만든 일회용 값이다. 응답 CSP 헤더에 `'nonce-값'` 을 싣고, 허용할 `<script>` 에 같은 값을 붙이면 브라우저가 그 스크립트만 실행한다.
- **코드**: `proxy.ts:6-13` 이 `createNonce()`(`csp.ts:5`)로 CSP 를 만들어 **요청 헤더와 응답 헤더 둘 다**에 싣는다. Next 는 요청 헤더의 CSP 에서 nonce 를 읽어 자기 스크립트에 붙인다.
- **한 줄 해설**: `layout.tsx:16` 의 `await headers()` 가 페이지를 동적 렌더로 만든다. 프리렌더(빌드 시 HTML 고정)되면 요청별 nonce 가 빠진다. 이 줄을 "쓰지 않는 값을 왜 기다리나"로 보고 지우면 CSP 가 깨진다.
- **수정 포인트**: 정책 문자열은 `csp.ts:9-22` 하나뿐이다. `proxy.ts:16-18` 의 `matcher` 가 `api`·`healthz`·`_next`·확장자 있는 경로를 CSP 대상에서 뺀다. `process.env` 를 읽지 않는 것도 의도다(개발용 `unsafe-eval` 분기를 두지 않는다).
- **엣지케이스**: nonce 가 실제로 HTML 의 모든 `<script` 에 붙는지는 서버 없이 확인되지 않는다. `scripts/live-check.ts:29-52` 의 `checkNonce` 가 배포 뒤 10회 요청으로 "nonce 전부 상이·모든 script 에 nonce"를 본다.

### infra/nginx/conf.d/pf.conf — 상류 재해석 · 헤더 상속 · 제한

- **목적**: 경로 라우팅과 공개 서버 보호 최소 세트(요청 제한·본문 상한·보안 헤더·내부 경로 차단).
- **핵심 개념(1) 상류 재해석**: `proxy_pass http://api:3001` 처럼 이름을 직접 쓰면 nginx 는 설정을 읽을 때 한 번만 IP 로 푼다. `docker compose up -d` 가 api 를 다시 만들어 IP 가 바뀌어도 proxy 는 옛 IP 를 붙든다. 그래서 `upstream` 블록에 `zone` + `server api:3001 resolve` + `resolver 127.0.0.11 valid=10s` 를 쓴다(`pf.conf:7-17`). `127.0.0.11` 은 compose 기본 네트워크의 내장 DNS 이고, `resolve` 는 nginx 1.27.3 이상 기능이다.
- **핵심 개념(2) 헤더 상속**: nginx 의 `add_header` 는 `location` 안에 하나라도 쓰면 바깥(server) 수준 `add_header` 를 전부 잃는다. 그래서 보안 헤더는 server 수준(`pf.conf:60-66`)에만 두고 `location` 에서는 `add_header` 를 쓰지 않는다.
- **한 줄 해설**:
  - `pf.conf:73` `proxy_set_header X-Forwarded-For ""` — 클라이언트가 보낸 XFF 를 api 로 넘기지 않는다. 실제 IP 는 `real_ip_header X-Forwarded-For`(`:30`)로 nginx 가 Funnel 이 덮어쓴 값에서 읽는다.
  - `pf.conf:77` 내부 경로(`healthz|readyz|metrics`)는 외부에 404 — `~*` 라서 대소문자를 무시한다. 그래서 `live-check` 가 `/healthz` 404 를 확인한다.
  - `pf.conf:48-52` 존별 `limit_req`(me 30r/m · auth 10r/m · write 5r/s · read 20r/s). 수치는 설계 제안값이며 AC-007 이 미결이다.
  - 로그 포맷(`:20-23`)은 `$uri`(쿼리 없음)만 쓴다 — OAuth `code`·`state` 가 로그에 남지 않게 하려는 것이다. IP·UA·쿠키는 넣지 않는다.
- **수정 포인트**: 새 경로는 `location` 을 추가하되 `proxy_pass` 대상은 `pf_api`/`pf_web` 상류 이름을 쓴다. 포트를 바꾸면 `compose.live.yaml`, `Dockerfile.web`(`PORT`), 헬스체크도 함께 바꾼다.
- **주의**: `resolve` 상류가 **기동 시점에** 이름을 못 풀 때의 동작은 nginx 문서에 없다(구현 판단 보류 항목). 그래서 `proxy` 가 api·web healthy 뒤에 뜨게 했다(`compose.live.yaml:147-151`).

### infra/compose/compose.live.yaml — 오버라이드 · 앵커 · 상한

- **목적**: 기존 `compose.yaml`(postgres) 위에 api·worker·web·proxy·migrate 를 얹는 운영 전용 파일. 서버 명령은 `docker compose --env-file .env -f infra/compose/compose.yaml -f infra/compose/compose.live.yaml <명령>`(`compose.live.yaml:3`).
- **핵심 개념**: 파일 맨 위 `x-` 항목(`:9-24`)은 compose 가 무시하는 확장 영역이고, `&이름` 앵커와 `<<: *이름` 병합(`:61`)으로 공통 설정을 재사용한다. `x-hardened` 는 `cap_drop: [ALL]`·`no-new-privileges`·`read_only`·`restart`·로그 회전이다.
- **한 줄 해설**:
  - `${VAR:?메시지}` — 값이 없으면 `compose config` 단계에서 멈춘다. `.env` 를 통째로 `env_file` 로 넘기지 않고 서비스마다 필요한 키만 환경에 넣는다(예: worker 는 OAuth 비밀을 받지 않는다).
  - 서비스마다 `mem_limit`·`pids_limit`(`:38-39` 등)과 `json-file` 20m×10 회전(`:9-13`). 공유 호스트에서 메모리 폭주와 로그 디스크 점유를 막으려는 것으로 레드팀 RT-2·RT-5 의 결과다. CPU 상한은 rootless Docker 에서 위임 설정 없이는 효과가 없어 뺐다(TD-17).
  - `ports: ["127.0.0.1:28080:8080"]`(`:130`) — 루프백에만 게시한다. 공개는 Funnel 만 통과한다.
  - postgres·nginx 이미지는 `태그@sha256:…` 로 digest 고정(`:29`, `:127`). 태그는 사람이 읽는 표시, digest 가 실제 고정이다.
- **수정 포인트**: 자원 상한은 서버 실측(L4-11) 뒤 조정할 값이다. 서비스 추가 시 `<<: [*pf-server, *hardened]` 를 복사하고 `tmpfs`(read_only 에서 쓰는 곳)·`healthcheck`·상한을 같이 넣는다. nginx 이미지 digest 는 `build.yml:24` 와 같아야 한다 — 하나만 바꾸면 CI 가 검사한 이미지와 운영 이미지가 갈린다.
- **엣지케이스**: `<<: [*a, *b]` 병합은 Bun 의 YAML 파서로는 풀렸지만 `docker compose config` 로는 아직 보지 못했다. CI `config-check` 가 첫 검사다(`build.yml:52-59` 가 상한·로그 설정이 실제 적용됐는지 `jq` 로 확인).

### .github/workflows/build.yml — 권한 · 푸시 조건 · 재해석 시험 · 푸시 스텝

- **목적**: PR·main 모두 이미지를 빌드·검사하고, main 에서만 GHCR 에 올린다.
- **핵심 개념**: 이 파일의 보안 틀은 `ci.yml` 과 같다 — 액션은 40자 SHA 로 고정, 셸 명령에 `${{ }}` 식을 넣지 않고 `env` 로 받는다, `persist-credentials: false`.
- **한 줄 해설**:
  - `build.yml:15-16` 최상단 권한은 `contents: read`. 쓰기(`packages: write`)는 `image` 잡에만(`:123-125`). 푸시·로그인 스텝은 `PUSH_ALLOWED`(`:134`, main 의 push·dispatch 일 때만 `'true'`)가 참일 때만 돈다. GHCR 의 `sha-` 태그가 전부 main 커밋이라는 불변식을 지키려는 것이다.
  - `:66-102` 상류 재해석 시험 — 가짜 api·web 컨테이너를 띄우고 proxy 를 붙인 뒤, api 를 지우고 **옛 IP 를 다른 컨테이너(`squatter`, 연결을 끊는 444)가 차지하게** 한 다음 같은 이름으로 api 를 다시 만든다. proxy 재시작 없이 `/api/me` 가 200 이면 재해석이 동작한 것이다. `:99` 가 새 IP 가 옛 IP 와 같으면 실패시킨다 — 같으면 시험이 아무것도 증명하지 못하기 때문이다. `sleep 15`(`:100`)는 `valid=10s` 보다 길어야 한다.
  - `:194` `trivy image --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1` — 높음 이상이면서 수정판이 있는 취약점만 실패시킨다. Trivy 는 서드파티 액션이 아니라 체크섬 검증한 릴리스 바이너리다(`:25-27`, `:108-114`).
  - `:202-209` 푸시 — 스모크·스캔을 통과한 **같은 로컬 이미지**에 `docker tag` 로 `sha-<7자>`·`main` 을 달아 `docker push` 한다. r1 은 여기서 이미지를 다시 빌드했다(아래 "바뀐 과정").
- **수정 포인트**: Trivy 버전을 올릴 때는 `TRIVY_VERSION`·`TRIVY_SHA256`(`:26-27`)을 같이 바꾼다(릴리스 자산 digest). nginx 이미지는 `NGINX_IMAGE`(`:24`).
- **주의**: 푸시 스텝은 `load: true` 로 로컬 docker 에 실린 이미지를 태그·푸시할 수 있다는 전제인데, CI 에서 한 번도 실행되지 않았다. 스모크가 같은 `$LOCAL_TAG` 로 `docker run` 하므로 실려 있을 가능성이 높다는 추론뿐이다. `image` 잡이 `config-check` 를 기다리지 않는 것(설정 검사가 빨강이어도 이미지가 올라간다)은 알고 둔 한계다(REVIEW-4, 사용자 결정).

### infra/docker/Dockerfile.{server,web} · .dockerignore · apps/web/package.json `start`

- **목적**: 서버에 소스 없이 이미지만으로 기동.
- **한 줄 해설**:
  - `Dockerfile.server:10` `bun install --frozen-lockfile --production --filter '!@pf/web'` — web 의존(next·react)을 서버 이미지에서 뺀다. 임시 폴더에서 같은 명령으로 확인했을 뿐 Docker 안 동작은 CI 가 첫 확인이다. 틀리면 `--filter` 부분만 지운다.
  - `Dockerfile.web:15-16` — Next 의 standalone 출력은 `.next/static` 과 `public` 을 복사하지 않는다. 그래서 두 번째 `COPY` 로 정적 자산을 얹는다. 같은 이유로 로컬 `start` 스크립트도 `cp -R .next/static …` 를 먼저 한다(`apps/web/package.json:8`). `cp -r` 이 아니라 `-R` 인 것은 Bun 셸이 소문자 `-r` 을 거부하기 때문이다.
  - `Dockerfile.web:14` `HOSTNAME=0.0.0.0` — standalone `server.js` 가 컨테이너 밖에서 접근되게 모든 인터페이스에 바인드한다.
  - `apps/web/next.config.ts:7` `outputFileTracingRoot` 가 저장소 루트라서 standalone 출력 안에서 서버 파일 경로가 `apps/web/server.js` 가 된다(`Dockerfile.web:19` 의 `CMD`).
  - `.dockerignore` 는 `.env*`(견본 포함)·`.git`·`docs`·`.pipeline-dev` 등을 빌드 컨텍스트에서 뺀다 — 비밀이 이미지 레이어에 들어가지 않게 하려는 것이다. `COPY . .` 를 쓰는 두 Dockerfile 의 안전망이다.
- **수정 포인트**: 베이스 이미지 digest 는 두 Dockerfile 이 같은 값이다(조회 2026-12-17). 갱신 때 둘을 함께 바꾼다. Next·React 버전은 `apps/web/package.json:11-13` 에서 정확히 고정되어 있다.

### scripts/live-check.ts · apps/api/test/live-env.test.ts — 배포 뒤 점검과 견본 가드

- **목적**: 사람이 서버에서 확인할 것을 판정 함수로 만들어 L2 로 지킨다.
- **한 줄 해설**:
  - `live-check.ts` 는 공개 주소에 `/` 10회와 `/api/me` 를 요청해 nonce·SSR·페이지 캐시 헤더 부재·보안 헤더 6종·세션 쿠키 속성(`Path=/`·HttpOnly·SameSite=Lax·Secure·Domain 없음)·`/healthz` 404 를 판정한다. 판정 함수(`checkNonce`·`checkSessionCookie`·`checkSecurityHeaders`)는 순수 함수라 `scripts/live-check.test.ts` 로 시험된다. 쿠키 값·응답 본문은 출력하지 않는다. 실행: `bun run live:check <URL>`(`package.json`).
  - `live-env.test.ts` 는 `infra/compose/live.env.example` 의 빈 비밀 자리를 더미로 채워 api 의 실제 설정 스키마(`apiSchema`)에 통과시킨다. `COOKIE_SECURE=false`·`__Host-` 없는 쿠키 이름·리다이렉트 오리진 불일치가 **거부**되는지도 본다. 견본이 운영 규칙에서 벗어나면 CI 가 먼저 잡는다.
  - `live-env.test.ts:23` `OAUTH_STATE_SECRET: "x".repeat(32)` — 일부러 엔트로피가 낮다(아래 "바뀐 과정" 3).
- **수정 포인트**: 새 운영 환경변수는 `live.env.example`·`compose.live.yaml` 의 `environment`·`live-env.test.ts` 의 `DUMMIES` 세 곳을 함께 고친다.

그 밖의 변경(한 줄씩): `tsconfig.json` 참조에 `apps/web` 추가 · `.gitignore`·`biome.json`·`.dependency-cruiser.cjs` 가 `apps/web/.next`·`next-env.d.ts`(생성 파일) 제외 · `bun.lock`·`apps/web/package.json` 의 `@types/node`(Next 가 요구) · `.env.example`·`bunfig.toml`·`compose.yaml`·`scripts/run-as.ts` 는 주석·안내 문구의 `.env`→`.env.dev`.

## 바뀐 과정에서 배울 것

### 1. 계획 r1 → r2: 레드팀이 "운영 첫 업데이트에서 터질 곳"을 짚었다

- **r1**: nginx 는 `proxy_pass http://api:3001` 고정 이름, compose 에 자원 상한·로그 회전 없음, `packages: write` 를 워크플로 최상단에 부여, 브랜치에서도 푸시, 이미지 OS 계층 스캔 없음, 베이스 이미지는 태그만.
- **지적(레드팀 RT-1~6)**: 가장 큰 것은 RT-1 이다. 런북의 업데이트 절차는 `up -d` 로 api·web 만 다시 만들고 proxy 는 그대로 두는데, 고정 이름 `proxy_pass` 는 시작 때 한 번만 IP 를 풀기 때문에 **첫 업데이트에서 502/503** 이 난다. 최초 기동의 L4 확인으로는 드러나지 않는다. 나머지 다섯은 공개 서버의 통상 위생이다 — 자원 상한(RT-2), 쓰기 토큰 범위·브랜치 푸시(RT-3), 이미지 스캔(RT-4), 로그 회전(RT-5, 설계 정본 ADR-027 에 이미 값이 있었는데 r1 이 옮기지 않았다), digest 고정(RT-6).
- **교정**: 수긍 5·보완 1. RT-1 은 `resolve` 상류 + CI 재해석 시험 + 서버 최초 기동 때 L4-10 연습으로. RT-6 은 베이스·nginx·postgres 만 digest 고정하고 **서버의 배포 참조는 태그로 유지**했다(태그가 main 에서만 생기고 사람이 옮겨 적는 값이 하나라, digest 둘(64자)보다 실수가 적다는 판단).
- **교훈**: "설정이 맞다"와 "설정이 **업데이트 후에도** 맞다"는 다른 검증이다. 최초 기동만 확인하는 계획은 재생성·롤백 경로를 놓친다.

### 2. 구현 r1 → r2: 모든 자동 검사가 초록인데 로그아웃이 항상 400 이었다

- **r1**: 로그아웃 `fetch` 를 계획 문장대로 "본문·`Idempotency-Key` 없음"으로 구현했다. lint·typecheck·`bun test`·`next build`·`live-check` 모두 통과.
- **지적**: 품질 리뷰·Bugfinder·영향분석 셋이 같은 곳(`auth-menu.tsx`)을 독립적으로 critical 로 지적해 하나로 병합됐다(REVIEW-1·BUGFINDER-1·IMPACT-1). 근거는 api 쪽 `SchemaGuard` 코드와 기존 시험 S11 이다. 원인은 계획 문장 자체가 api 가드 계약과 어긋나 있었는데 구현이 그 문장을 따른 것이다. 로그아웃 클릭 경로를 지키는 자동 시험이 없어(REVIEW-3) 사람의 L4 에서야 드러났을 결함이다.
- **교정(5항목)**: ① `logoutInit()` 로 JSON 헤더·`{}` 본문 ② 그 함수의 L2 시험 — `headers` 줄을 지우면 실패하는 것을 실측하고 원복 ③ GHCR 푸시를 재빌드가 아니라 검사한 이미지에 `docker tag`+`push` 로(REVIEW-2) ④ 시험 상수 `OAUTH_STATE_SECRET` 의 저엔트로피화(IMPACT-2) ⑤ `start` 의 정적 자산 복사(BUGFINDER-2). 설계안 중 "api 가 로그아웃은 JSON 검사를 면제"하는 쪽은 S11 이 계약으로 고정해 버렸으므로 기각하고 클라이언트를 맞췄다.
- **교훈**: 다른 쪽이 이미 강제하는 계약(여기서는 api 의 가드)은 계획 문장이 아니라 **그 가드 코드와 시험**에서 읽는다. 클라이언트 요청 모양은 순수 함수로 떼어 L2 에서 지킨다.

### 3. r2 안에서 얻은 작은 교훈 셋

- **재빌드 푸시는 "검사한 것 = 배포하는 것"을 깬다.** 캐시가 전부 맞을 때만 같은 이미지다. 캐시가 일부 빗나가면 `next build` 가 다시 돌고 스모크·Trivy 를 거치지 않은 이미지가 `sha-` 태그를 받는다(`build.yml:202-209` 가 현재 형태).
- **더미 시크릿도 gitleaks 의 대상이다.** `.gitleaks.toml:48-56` 은 `0123456789abcdef…` 상수를 `routes.test.ts` 경로와 줄이 **함께** 맞을 때만 허용한다. 새 파일 두 곳(`live-env.test.ts`·`build.yml`)에는 적용되지 않아 걸릴 가능성이 있었다. 커밋 전이라 이력 문제 없이 `x` 32자로 바꿔 허용목록을 늘리지 않았다. 이 값은 설정 검증이 길이(32바이트 이상)만 보기 때문에 쓸 수 있다.
- **제안은 돌려 본 뒤 받아들인다.** 리뷰가 제안한 `cp -r` 은 Bun 셸에서 `illegal option -- r` 로 실패해 `cp -R` 로 고쳤다. 리뷰어 제안 중 `미검증 제안` 표기가 있는 것은 실행 수단이 없는 상태에서의 추정이다.

## "이제 혼자 수정하려면"

| 바꾸려는 것 | 어디를 보나 | 같이 볼 곳·주의 |
|---|---|---|
| 로그아웃·로그인 요청 모양 | `apps/web/src/lib/me.ts:28-35`, 시험 `apps/web/test/me.test.ts:9-18` | 호출은 `auth-menu.tsx:49`. 시험은 모양만 지키고 호출 배선은 못 지킨다 |
| CSP 정책 | `apps/web/src/lib/csp.ts:9-22`, 시험 `apps/web/test/csp.test.ts` | `layout.tsx:16` 의 `await headers()` 와 `proxy.ts:16-18` 의 `matcher` 를 건드리지 않는다 |
| 새 URL 라우팅·요청 제한 | `infra/nginx/conf.d/pf.conf:86-112`(location), `:48-52`(limit_req_zone) | `location` 안에서 `add_header` 금지(상속 끊김). 바꾼 뒤 `config-check` 의 `nginx -t`·재해석 시험이 통과해야 한다 |
| 서비스 추가·자원 상한 | `infra/compose/compose.live.yaml`(서비스 블록, 상한 `mem_limit`·`pids_limit`) | `build.yml:56` 의 서비스 목록 `for svc in …` 도 같이 고친다 |
| 운영 환경변수 추가 | `infra/compose/live.env.example` · `compose.live.yaml` `environment` · `apps/api/test/live-env.test.ts` `DUMMIES` | 비밀 값은 견본에서 비워 둔다. 시험 더미는 저엔트로피로 |
| 이미지·베이스 digest 갱신 | `Dockerfile.server:5`·`Dockerfile.web:3,11`(같은 값), `compose.live.yaml:29,127`·`build.yml:24`(nginx 같은 값) | 갱신하면 태그 표시와 조회 날짜 주석을 함께 |
| GHCR 푸시 조건·태그 | `build.yml:134`(`PUSH_ALLOWED`), `:202-209`(푸시), `:123-125`(권한) | 브랜치에서 푸시하게 만들면 `sha-` 태그 불변식이 깨진다 |
| Trivy 기준·버전 | `build.yml:25-27`, `:117`, `:194` | 수정판 없는 취약점은 의도적으로 통과(`--ignore-unfixed`) |
| 개발 환경파일 이름 | `package.json` 의 `--env-file=.env.dev` 7곳 | 개발 안내 문서(README·`docs/design/02-dev-environment.md`)가 아직 `.env` 로 적혀 있다 — 문서 단계 몫 |
| 공개 후 확인 | `bun run live:check https://qd.tail91f132.ts.net` | 서버 안쪽(healthy·종료 시간·상한)은 이 도구가 보지 않는다 |

도메인 문서로 옮겨야 할 지식(교육 문서에만 두지 않는다): 로그아웃 요청은 본문이 없어도 `Content-Type: application/json` 이 필수다 — `docs/design/03-api-contract.md:178` 요청 칸이 "(없음)"이라 §1(`:16`)을 가리키는 상호 참조가 필요하다. 런북·README·TD-17(CPU 상한·빌드/푸시 잡 분리·표시 이름 변경 UI 등)도 문서 단계 몫이다.

알려진 미확인(코드만으로는 단정할 수 없다): ① api 가 어느 주소에 바인드하는지 — `apps/api/src/compose/root.ts:104` 의 `HttpServerComponent` 가 호스트명을 주지 않아 런타임 기본값에 기댄다. 기본이 루프백이면 nginx 의 `api:3001` 연결이 실패한다. 서버를 띄워 봐야 안다(리스크 파일 기록 대상). ② `build.yml` 푸시 스텝·`<<: [*a, *b]` 병합·`resolve` 상류의 기동 직후 동작·Trivy·gitleaks 는 CI 첫 실행이 판정한다.

## 더 학습하면 좋은 개념

- **CSP nonce + `strict-dynamic`**: 허용 스크립트가 만든 스크립트까지 신뢰하는 방식. `unsafe-inline` 을 대체한다.
- **nginx upstream `resolve`**: 이름 해석을 주기적으로 갱신. 컨테이너가 재생성되는 환경의 표준 대응이다.
- **공급망 위생**: 액션 SHA 고정, 베이스 이미지 digest 고정, 최소 권한 `GITHUB_TOKEN`, 이미지 스캔.
- **Next standalone 출력**: 추적된 파일만 복사해 `server.js` 를 만든다. `public`·`.next/static` 은 직접 복사해야 한다.
- **회귀 가드의 방향**: 시험은 "통과한다"가 아니라 "고치기 전에는 실패한다"로 검증된다(이번 `logoutInit`·재해석 시험).

## 남은 질문

1. `SchemaGuard(false)` 의 `false` 는 무엇을 면제하고 무엇은 면제하지 않는가? 그래서 로그아웃 요청에 어떤 헤더가 필요하고 어떤 헤더는 넣지 않는가?
2. nginx `add_header` 를 `location` 안에 쓰면 왜 보안 헤더가 사라지는가? 이 설정에서 그 규칙을 어기지 않으려고 무엇을 했는가?
3. 재해석 시험에서 `squatter` 컨테이너와 `new_ip != old_ip` 검사를 빼면 시험이 어떻게 무력해지는가?

---

## 커밋 메시지 (복사해서 바로 사용 가능)

> 기존 커밋 컨벤션을 따름 (`git log` 확인 결과: 한국어, Conventional Commits `type(scope):` 접두사, 제목 끝의 PR 번호는 머지가 붙임, 본문은 `- ` 항목, 끝에 `Authorship:` 와 `Co-Authored-By:` 트레일러). 직접 작성 코드는 없어 `직접 작성:` 줄은 넣지 않았고 `Authorship: G`(AI 생성, 검토만)로 적었다 — 읽고 고친 곳이 있으면 `A` 로 바꾼다. `.claude/kb/pipeline-kb.db` 는 이 변경과 별개라 이 커밋에 넣지 않고 직전 선례처럼 `chore(kb)` 커밋으로 분리한다.

```
feat(web): 로그인 가능한 최소 공개 사이트의 웹 셸·nginx·운영 compose·GHCR 빌드를 더한다 (S5-1 최소판)

- apps/web 신설: Next 16 standalone 셸, 같은 출처 /api/me 로 로그인 표시, 요청별 nonce CSP, /healthz
- 로그아웃 요청에 JSON Content-Type·{} 본문을 싣는 logoutInit 분리, api SchemaGuard 400 회피와 L2 가드
- infra/nginx·compose.live.yaml: /api→api · /→web, upstream resolve 로 상류 IP 재해석, 요청 제한·보안 헤더, 서비스별 mem·pids 상한·로그 회전, postgres·nginx digest 고정
- infra/docker·build.yml: pf-server·pf-web 이미지 2종, image 잡만 packages 쓰기, main 에서만 푸시, 스모크·Trivy 통과한 로컬 이미지를 재빌드 없이 태그·푸시, 상류 재해석 시험(옛 IP 점유)
- scripts/live-check.ts·live-env.test.ts: 공개 주소 판정과 운영 env 견본 가드를 L2 로 고정, 시험 상수는 gitleaks 회피용 저엔트로피
- 개발 환경파일을 .env.dev 로 분리(package.json 스크립트 7개·안내 주석), 운영 .env 는 서버에만 둠
- 서버 코드 변경 없음, 계획·구현이 레드팀 6건·리뷰 5건으로 각각 한 번씩 재작성됨
- 검증: apps/web·live-env 시험 15 pass, logoutInit 헤더 제거 시 실패 실측 후 원복, biome 오류 0, tsc 통과, next build 성공, 로컬 standalone 에 live-check web 항목 통과
- 검증: 전체 bun test 는 기준선과 같은 swc 3 fail 외 통과
- 미검증: docker 빌드·compose config·nginx -t·Trivy·GHCR 푸시·gitleaks(호스트에 도구 없음, PR 의 ci·build 가 첫 확인), 서버 L4
- 미닫음: 런북·README·TD-17·로그아웃 JSON 필수 계약 문서화, 리뷰 잔여 REVIEW-4·5·6·IMPACT-3·4

Authorship: G
Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
```
