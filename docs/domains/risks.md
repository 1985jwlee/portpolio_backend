# 리스크 — 실제 동작을 봐야 알 수 있는 잠재 위협

이 저장소에서 **확실하지 않은 것**, 곧 코드를 읽어서는 판정되지 않고 서버·CI·브라우저에서 실제로 돌려 봐야 아는 의심을 모은다. 기술부채([`tech-debt.md`](tech-debt.md))는 "알면서 미룬 것"이고 이 문서는 "아직 모르는 것"이다. 항목이 사실로 드러나면 결함이 되어 TD 로 옮기거나 고치고, 괜찮다고 드러나면 [확인된 항목](#확인된-항목)으로 옮긴다.

첫 기록은 `public-site-deploy` 런(로그인 가능한 최소 공개 사이트, 2026-12-18)의 삼중 리뷰·영향분석·구현 판단 보류에서 옮겼다. 근거 산출물은 gitignore 된 `.pipeline-dev/` 에만 있어 사실만 옮겼고, 줄 번호는 이 문서를 쓸 때의 작업 트리 기준이다.

**2026-12-19 갱신(`live-verify-prep` 런).** 로컬에서 볼 수 있는 항목을 `bun run verify:local --images` 로 확인해 상태를 바꿨다. 근거는 gitignore 된 `.local-verify/report.md` 이고 그 결과는 HEAD `6c90be8`·**미커밋 작업 트리**(지문 `af4ad7fdd374…`)·2026-12-18T18:27Z·win32 bun 1.4.5·WSL docker 29.1.3 위의 것이다. 이 보고서를 인용하려면 먼저 `bun run verify:local --check-fresh` 로 신선도를 본다. 로컬 확인은 L3 이고 운영 확인(L4)이 아니다. WSL docker 데몬은 운영의 rootless 와 다르다. 못 본 것은 `미확인` 으로 두었다. 참고로 사이클 1 리뷰가 찾은 `.local-verify/logs/db.log` 의 비밀 로그(`DATABASE_URL_*` 값 9회분 누적)는 사이클 2 재실행의 `resetLogs`(`scripts/verify-local/procs.ts:55-59`)가 지웠다는 것이 리뷰 기록이다. `.local-verify/` 는 gitignore·dockerignore 대상이라 커밋되지는 않았다.

## 기록 규칙

- **항목을 지우지 않는다.** 확인되면 [확인된 항목](#확인된-항목) 표로 옮기고 확인 방법·날짜·결과를 적는다. 번호(R-n)는 재사용하지 않는다.
- 항목마다 **무엇이 의심인가 / 근거 / 왜 아직 확인이 안 됐나 / 확인 방법 / 틀렸을 때 영향 / 상태** 여섯 칸을 채운다.
- 확인 방법의 등급은 파이프라인 검증 등급(L2 = 호스트 자동 시험, L3 = CI·대역, L4 = 실서버·실계정)을 쓴다.
- **상태** 는 `미확인` → `확인됨(문제 없음)` 또는 `확인됨(결함 → TD-n)` 이다. 추측으로 상태를 바꾸지 않는다.
- 이 문서에 적힌 위험이 "일어난다"는 뜻이 아니다. 일어날 수 있는데 아직 본 적이 없다는 뜻이다.

## 한눈표

| ID | 의심 | 확인 방법 | 상태 |
|---|---|---|---|
| R-1 | API 가 컨테이너 밖에서 닿는 주소로 열리는가(바인드 주소) | L4 서버 기동 | 확인됨(문제 없음, 2026-12-19 — 운영 L4) |
| R-2 | nginx 가 기동 시점에 상류 이름을 못 풀면 어떻게 되는가 | L3 CI | 확인됨(문제 없음 — CI `config-check`·운영 기동·`web`/`api` 재생성 뒤 약 2초 복구, IP 가 바뀌는 경우는 CI `squatter` 시험) |
| R-3 | compose `<<: [*a, *b]` 병합이 `docker compose` 에서 풀리는가 | L3 CI | 확인됨(문제 없음, 2026-12-19 — CI `config-check`·운영 기동) |
| R-4 | `bun install --filter '!@pf/web'` 가 Docker 빌드 안에서 같게 동작하는가 | L3 CI | 확인됨(문제 없음 — 로컬 L3, CI 재확인 남음) |
| R-5 | Next standalone 이 Bun isolated 링커 모노레포에서 완결되는가 | L3 CI | 확인됨(문제 없음 — 로컬 L3, 정적 자산은 L4 남음) |
| R-6 | web 이미지가 `docker stop` 15초 안에 종료 코드 0·143 으로 끝나는가 | L3 CI | 확인됨(문제 없음 — 운영 rootless 에서 0.15초·143, 2026-12-19) |
| R-7 | rootless Docker 경로에서 nginx 가 클라이언트 IP 를 받는가 | L4 서버 | 확인됨(문제 없음, 2026-12-19 — 런북 8-5절 L4-6) |
| R-8 | Funnel 의 `X-Forwarded-For` 다중값·IPv6 처리 | L4 서버 | 확인됨(문제 없음, 2026-12-19 — 위조·다중값 우회 불가, 둘째 클라이언트 구분 확인. IPv6 는 이 PC 에서 연결되지 않아 미확인) |
| R-9 | 자원 상한·로그 회전이 rootless 데몬에서 실제로 걸리는가 | L4 서버 | 확인됨(문제 없음, 2026-12-19) |
| R-10 | gitleaks·Trivy 가 첫 실행에서 무엇을 보고하는가 | L3 CI | 확인됨(문제 없음 — 첫 실행의 실패는 고쳤다, 2026-12-19) |
| R-11 | `load: true` 로 실린 로컬 이미지를 `docker tag`·`push` 할 수 있는가 | L3 CI(main) | 확인됨(문제 없음, 2026-12-19 — main 푸시 통과) |
| R-12 | proxy matcher 가 `/apiary` 같은 접두 일치 경로를 CSP 에서 빼는가 | 라우트 추가 시 | 확인됨(결함 → TD-18 18-13) |
| R-13 | Next 가 내는 인라인 `<style>`·`<script>` 에 nonce 가 붙는가 | L4 브라우저 | 확인됨(문제 없음 — 로컬 브라우저, 운영 L4-4 남음) |
| R-14 | `scripts/live-check.test.ts` 13건이 실제로 통과하는가 | L2 실행 | 확인됨(문제 없음) |
| R-15 | 로그아웃 배선(`auth-menu.tsx` → `useMe` → `signOut`)이 인라인 fetch 로 되돌아가도 시험이 잡는가 | 시험 구조 판단 | 미확인(운영 로그아웃은 동작 — 시험 구조 보강은 미룸) |
| R-16 | `arch`·`check-cqrs`·`check-purity` 가 이 호스트에서 swc 로딩에 실패하는 원인 | L2 호스트 조사 | 미확인(이 PC 환경 — CI `arch` 는 통과, 2026-12-19) |
| R-17 | `?loginError=`(빈 값)이 실패 안내를 띄우는 동작이 의도인가 | 판단·L4 | 미확인(의도 미결 — 빈 값 처리는 정하지 않음) |
| R-18 | 로그인 거절 복귀 경로가 `/.//evil.com` 을 `//evil.com` 으로 만들 수 있는가 | L2 시험 | 확인됨(문제 없음) |
| R-19 | 로컬 Bun 1.4.5 로 만든 `bun.lock` 을 CI Bun 1.4.4 가 받는가 | L3 CI | 확인됨(문제 없음, 2026-12-19 — CI `bun install --frozen-lockfile`) |
| R-20 | `bun.lock` 의 루트 `@types/node` 해석 변경(26.6.11 → 22.20.8)의 영향 | L1 타입 검사·영향 조사 | 확인됨(문제 없음 — 로컬 typecheck, CI `check` 남음) |
| R-21 | rootless 에서 읽기 전용 bind mount 한 디렉터리의 호스트 권한 | L4 서버 | **결함 확인 후 해소**(2026-12-19, 런북 U4 에 반영) |
| R-22 | 커밋이 없는 동안 새로 공개된 저장소 권고를 알 수 없다 | 운영 확인 | 미확인(감수 — PR·main 푸시에서만 검사, 2026-12-25) |

---

## R-1 — API 바인드 주소

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | api 는 `Bun.serve` 에 `port` 만 주고 `hostname` 을 주지 않는다. Bun 의 기본 hostname 이 루프백이면 같은 컨테이너 안(`127.0.0.1:3001`)에서만 응답하고, proxy 가 `api:3001` 로 거는 연결과 다른 컨테이너의 접근이 실패한다. 반대로 모든 인터페이스라면 문제가 없다 |
| **근거** | `apps/api/src/compose/root.ts:103-106`(`HttpServerComponent` 에 `port`·`fetch` 만 넘긴다) · `packages/infra/src/lifecycle/http-server-component.ts:29-32`(`Bun.serve({ port, fetch })`) · 헬스체크는 컨테이너 안 `127.0.0.1:3001/readyz`(`infra/compose/compose.live.yaml:77`), proxy 상류는 `server api:3001`(`infra/nginx/conf.d/pf.conf:10`) |
| **왜 아직 확인이 안 됐나** | Bun 기본값은 저장소 코드나 문서에 적혀 있지 않다. 헬스체크가 컨테이너 안에서 도는 탓에 헬스체크가 통과해도 proxy 의 연결은 보증되지 않는다. 확인하려면 컨테이너를 띄워야 하고 리뷰 환경에는 Docker 가 없었다 |
| **확인 방법** | L4 서버 첫 기동 직후 `pfc ps` 의 api healthy 와 별개로 proxy 컨테이너에서 `api:3001` 에 요청해 본다(런북 U7 의 L4-2 `live-check` 통과가 간접 증거). 로컬이면 `docker run` 한 api 컨테이너에 다른 컨테이너에서 `curl api:3001/readyz` |
| **틀렸을 때 영향** | api 가 healthy 로 보이는데 사이트의 `/api/*` 가 전부 502·503 이다. 수정은 `HttpServerComponent` 에 `hostname: "0.0.0.0"` 을 주는 한 줄이지만 packages/infra 변경이라 시험이 따른다 |
| **상태** | **확인됨(문제 없음)** (2026-12-19, 운영). `proxy` 컨테이너가 `api:3001` 로 상류에 닿는다 — 공개 주소의 `/api/me` 가 손님 응답을 돌려주고(`kind:"anonymous"`), 로그인·로그아웃이 끝까지 동작하며, `live:check` 6/6 이 통과했다. api 가 루프백에만 열렸다면 이 경로가 성립하지 않는다. `Bun.serve` 의 기본 `hostname` 이 모든 인터페이스라는 것을 이 동작이 보인다. 코드에서 `hostname` 을 명시하는 일은 하지 않았다 |

## R-2 — nginx `resolve` 상류가 기동 시점에 이름을 못 풀 때

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | 상류가 `server api:3001 resolve` 이고 resolver 는 compose 내장 DNS(`127.0.0.11`)다. nginx 가 시작할 때 api·web 이름이 아직 풀리지 않으면 시작을 거부하는지, 빈 상류로 뜨고 나중에 따라가는지 nginx 문서에 적혀 있지 않다 |
| **근거** | `infra/nginx/conf.d/pf.conf:6-16` · 순서 보증은 `depends_on` 의 api·web `service_healthy` 뿐(`infra/compose/compose.live.yaml:146-151`) · 재해석 시험은 `.github/workflows/build.yml` 의 `config-check` 잡(옛 IP 점유 → 새 IP ≠ 옛 IP → 15초 대기 → `/api/me` 200) |
| **왜 아직 확인이 안 됐나** | 구현 환경에 Docker·nginx 가 없었다. 구현은 "CI `nginx -t`(`--add-host`)와 재해석 시험이 실제를 본다"고 판단을 보류했고, 막히면 시험 컨테이너를 사용자 정의 네트워크에서 돌리도록 고친다는 대응만 정해 두었다 |
| **확인 방법** | L3 — PR 의 `build` 워크플로 `config-check` 잡 결과. 별도로 L4-10(`pfc up -d --force-recreate api web` 뒤 proxy 를 건드리지 않고 20초 뒤 `live-check`). CI 의 데몬은 루트풀이라 rootless 서버와 같은 데몬이 아니다 |
| **틀렸을 때 영향** | proxy 가 기동하지 못하거나, 업데이트 직후 502 가 풀리지 않아 `pfc restart proxy` 를 매번 해야 한다. 런북은 후자를 "재해석 실패 신호"로 기록하게 해 두었다 |
| **상태** | **확인됨(문제 없음)** (2026-12-19). PR `build` 의 `config-check` 가 통과했고, 운영에서 `pfc up -d --force-recreate api web` 뒤 `proxy` 를 건드리지 않고 `/` 가 약 2초 만에 `200` 이 됐다. 다만 이번 재생성은 컨테이너 IP 가 그대로여서 **IP 가 바뀌는 경우의 따라가기는 운영에서 보지 못했다**(CI `squatter` 시험이 본다). 부수 관측: `web` 이 멈춰 있는 동안 요청은 `502` 가 아니라 응답 없이 멈췄다(약 50초, 감시 5초 제한 초과) — [TD-17](tech-debt.md) 17-11. **(2026-12-25)** 위 `squatter` 시험은 `pf_api` 상류를 본다. nginx 의 `/api/*` 상류를 `web` 으로 바꾸면([TD-20](tech-debt.md) 20-3) 가짜 web 이 `/api/me` 에 답해 api 의 IP 변화를 더는 보지 않는다. 그때는 web 안의 `fetch` 가 따라가는지를 따로 확인한다 |

## R-3 — compose YAML 병합 `<<: [*pf-server, *hardened]`

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | `migrate`·`api`·`worker` 가 앵커 둘을 배열로 병합하고, `web` 은 하나만 병합한다. `docker compose config` 가 이 병합과 최상위 `x-` 확장 필드를 기대대로 푸는지 보지 못했다 |
| **근거** | `infra/compose/compose.live.yaml:42`(`<<: *pf-server`), `:61`·`:91`(`<<: [*pf-server, *hardened]`), `:111`(`<<: *hardened`), `:9-24`(앵커 정의) |
| **왜 아직 확인이 안 됐나** | Bun 의 YAML 파서로는 병합이 풀렸지만 `docker compose config` 는 이 호스트에서 돌리지 못했다. 병합 키 처리는 구현체마다 다를 수 있다 |
| **확인 방법** | L3 — `build` 워크플로 `config-check` 잡이 `docker compose ... config` 출력을 `jq` 로 보고 여섯 서비스 모두에 `mem_limit`·`pids_limit`·`json-file` 20m×10 이 있는지 검사한다. 이 잡의 첫 결과가 판정이다 |
| **틀렸을 때 영향** | 병합이 풀리지 않으면 자원 상한·로그 회전·`cap_drop`·`read_only` 가 해당 서비스에서 빠진다. CI 검사가 상한과 로그 회전은 잡지만 `cap_drop`·`read_only` 는 jq 검사 대상이 아니면 조용히 빠질 수 있다(`확인 필요` — jq 조건식의 대상 키를 이 문서 작성 중 확인하지 않았다) |
| **상태** | **확인됨(문제 없음)** (2026-12-19). `main`(`b98c34b`) 의 `build` `config-check` 잡에서 `compose 설정 검사(더미 값)`·`nginx -t`·상류 재해석 시험이 모두 통과했다. 운영 서버에서는 같은 파일로 `pfc config -q` 가 종료 0 이었고 다섯 컨테이너의 `mem_limit`·`pids_limit`·`json-file 20m × 10` 이 `docker inspect` 로 확인됐다(런북 8-5절 L4-11·L4-12) |

## R-4 — Docker 빌드 안의 `bun install --filter '!@pf/web'`

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | 서버 이미지는 web 워크스페이스를 빼고 운영 의존만 설치한다. `--frozen-lockfile --production --filter` 조합이 컨테이너 빌드 컨텍스트(`COPY . .`) 안에서도 호스트와 같게 동작하는지 |
| **근거** | `infra/docker/Dockerfile.server:10` · 구현 산출물의 판단 보류(임시 폴더에 `package.json`·`bun.lock` 만 복사해 같은 명령을 돌렸을 때 web 이 빠지고 종료 0) · bugfinder X-1(`bun install --help` 에 `-F, --filter` 존재, 종료 0) |
| **왜 아직 확인이 안 됐나** | 옵션 존재와 임시 폴더 동작은 확인했으나 Docker 빌드는 돌리지 못했다. `drizzle-orm` 이 `packages/db` 의 dependencies 라 `--production` 에서 남는다는 것은 `package.json` 대조로 확인했다 |
| **확인 방법** | L3 — `build` 워크플로 `image` 잡(server 갈래)의 빌드 단계와 스모크(설정 없이 세 진입점이 종료 코드 78 이면 의존 누락이 없다는 뜻) |
| **틀렸을 때 영향** | 빌드가 실패하거나 런타임 의존이 빠진 이미지가 만들어진다. 후자는 스모크가 78 대신 1 을 보고 실패한다. 구현이 정해 둔 대응은 `Dockerfile.server` 의 RUN 한 줄을 `bun install --frozen-lockfile --production` 으로 바꾸는 것이다 |
| **상태** | **확인됨(문제 없음 — 로컬 L3)** (2026-12-19). `verify:local --images` 가 WSL docker 에서 `infra/docker/Dockerfile.server` 를 빌드했고(`build-server` 통과) 설정 없이 세 진입점(`apps/api/src/main.ts`·`apps/worker/src/main.ts`·`scripts/db-migrate.ts`)이 종료 코드 78 로 끝났다. 의존 누락이면 78 대신 1 이 나온다. CI `image` 잡의 첫 실행이 같은 결과를 내는지는 아직 보지 못했다 |

## R-5 — Next standalone 과 Bun isolated 링커의 완결성

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | G3 spike 는 단독 폴더·hoisted 설치였다. 이 저장소는 모노레포에 Bun isolated 링커라 standalone 추적이 심볼릭 링크를 따라가며 모든 모듈을 담는지, 그리고 `COPY --from` 이 그 링크를 보존하는지 확신이 없다 |
| **근거** | `infra/docker/Dockerfile.web:15-16`(standalone 복사 · static 복사) · `apps/web/next.config.ts`(`outputFileTracingRoot` 를 저장소 루트로) · 계획 위험 K1(실패하면 `--linker=hoisted`) |
| **왜 아직 확인이 안 됐나** | 로컬 `next build` 와 로컬 standalone 기동·`live-check` web 항목은 통과했지만 Docker 이미지로는 돌려 보지 못했다 |
| **확인 방법** | L3 — `build` 워크플로 `image` 잡(web 갈래) 스모크가 `/healthz` 200·`/` 의 `/ko`·`/en` 307·`/ko` 의 CSP nonce 와 200 을 본다. 정적 자산 404 는 이 스모크가 보지 못하므로(`/_next/static/` 미조회) L4-4(하이드레이션) 에서 본다 |
| **틀렸을 때 영향** | 이미지가 기동 때 모듈을 못 찾는다(스모크가 잡는다). 자산 누락은 페이지가 "확인하는 중…"에서 멈추는 모양으로 L4 에서만 드러난다 |
| **상태** | **확인됨(문제 없음 — 로컬 L3, 정적 자산 제외)** (2026-12-19). `verify:local --images` 가 `Dockerfile.web` 을 빌드해 컨테이너로 띄우고 `/healthz` 200(`web-healthz`)과 `/` 응답 CSP 의 nonce(`web-csp-nonce`)를 확인했다. 정적 자산(`/_next/static/`)은 이 단계가 보지 못한다. 로컬 browser 단계(Edge)는 이미지가 아니라 로컬 standalone 기준이라 간접 증거일 뿐이다. 하이드레이션은 L4-4 로 남는다 |

## R-6 — web 이미지의 우아한 종료

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | `docker stop -t 15 web` 이 15초 안에 끝나고 종료 코드가 0 또는 143 인지. Next standalone `server.js` 가 SIGTERM 에 어떻게 반응하는지는 이미지에서 본 적이 없다 |
| **근거** | `.github/workflows/build.yml:191-197` · `infra/compose/compose.live.yaml:119`(`stop_grace_period: 15s`) · bugfinder 장부(14초 통과·15초 실패·0·143 허용은 손계산) |
| **왜 아직 확인이 안 됐나** | 손계산으로는 판정할 수 없는 Docker 전용 경로라 사용자가 CI 첫 실행으로 넘겼다(사이클 1 M-3) |
| **확인 방법** | L3 — 같은 스모크 단계. L4-7 은 서버에서 `time docker compose ... stop web` |
| **틀렸을 때 영향** | PID 1 이 신호를 받지 못하면 15초를 채우고 137 로 죽는다. 배포 중 진행 중 요청이 끊긴다 |
| **상태** | **확인됨(문제 없음)** (2026-12-19). 운영 rootless 데몬에서 `docker stop -t 15 pf-web-1` 이 0.15초에 끝났고 종료 코드 143, `OOMKilled=false`, `web` 로그에 예외가 없었다(런북 8-5절 L4-7). 앞서 로컬 L3 의 1초·143 과 같은 결과다 |

## R-7 — rootless Docker 에서의 실제 클라이언트 IP

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | nginx 는 `127.0.0.1`·사설 대역에서 온 `X-Forwarded-For` 만 믿는다. rootless 포트 게시에서 nginx 가 보는 출발지가 그 대역 안인지, Funnel 이 넣은 실제 IP 가 `$remote_addr` 로 올라오는지 확인하지 못했다 |
| **근거** | `infra/nginx/conf.d/pf.conf:26-31`(`set_real_ip_from` 4개 · `real_ip_header X-Forwarded-For` · `real_ip_recursive off`), IP 별 제한 `:48-51` · `docs/adr/ADR-051-funnel-g14-measurement-results.md:61`·`:67` · 계획 위험 K5 |
| **왜 아직 확인이 안 됐나** | 저장소에 rootless 포트 드라이버 기록이 없다(`docs`·`infra` 에서 `port driver`·`slirp`·`pasta` 검색 0건). 서버에서만 보인다 |
| **확인 방법** | L4 — 런북 L4-6: 개발 PC 에서 `/api/auth/github` 를 20회 연속 요청해 429 를 받은 직후 휴대폰(셀룰러)에서 같은 주소가 302 면 통과. 포트 드라이버 값을 함께 기록한다 |
| **틀렸을 때 영향** | 모든 요청이 한 주소로 묶여 IP 별 `limit_req` 가 사이트 전체 한도가 된다. 한 명이 모두를 429 로 막을 수 있다. 고치는 길은 `set_real_ip_from` 을 관측된 홉으로 좁히거나 전역 상한 판(`41-limits-global`)으로 바꾸는 것이다 |
| **상태** | **확인됨(문제 없음)** (2026-12-19). 서버 루프백에서 서로 다른 `X-Forwarded-For` 가 서로 다른 제한 키로 취급됐다(같은 값 6회 `302` 뒤 `429`, 다른 값 `302`). rootless(vpnkit·builtin 포트 드라이버)가 보여 주는 출발 주소가 `set_real_ip_from` 대역에 들어간다 |

## R-8 — Funnel 의 `X-Forwarded-For` 다중값·IPv6

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | ADR-051 은 위조 값이 덮어써져 도착하지 않음을 실측했지만 헤더가 여러 값이거나 클라이언트가 IPv6 일 때의 모양은 측정하지 않았다. `real_ip_recursive off` 는 마지막 값만 쓴다 |
| **근거** | `docs/adr/ADR-051-funnel-g14-measurement-results.md:61`(덮어쓰기 실측)·`:67`(다중값·IPv6 미측정) · `infra/nginx/conf.d/pf.conf:30-31` |
| **왜 아직 확인이 안 됐나** | 실경유 측정은 Funnel 이 켜진 서버에서만 된다 |
| **확인 방법** | L4 — 런북 L4-6 과 함께, IPv6 클라이언트(셀룰러)에서 접근 로그의 IP 모양을 본다(접근 로그는 IP 를 남기지 않으므로 `limit_req` 반응으로 간접 확인) |
| **틀렸을 때 영향** | IPv6 클라이언트가 제대로 구분되지 않아 R-7 과 같은 모양으로 한도가 한곳에 몰린다 |
| **상태** | **확인됨(문제 없음)** (2026-12-19). 공개 주소에서 `X-Forwarded-For` 를 바꾸거나 다중값을 보내도 제한을 우회할 수 없었고, 이 PC 가 제한에 걸린 동안 iPhone(셀룰러)의 로그인 시작이 별개로 `302` 를 받아 로그인까지 끝났다(런북 8-5절 L4-6). **IPv6 경로는 이 PC 에서 연결되지 않아 확인하지 못했다** |

## R-9 — 자원 상한·로그 회전의 rootless 적용

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | `mem_limit`·`pids_limit` 은 rootless 데몬이 cgroup v2 + systemd 일 때만 적용된다(Docker 문서: cgroup v1 에서는 `--memory`·`--pids-limit` 무시). 서버가 이 조건인지 모른다. 로그 회전은 compose 서비스별로 걸었으니 데몬 설정과 무관한지는 `docker inspect` 로 봐야 한다 |
| **근거** | `infra/compose/compose.live.yaml:9-13`(로그), `:38-39`·`:57-58`·`:87-88`·`:107-108`·`:122-123`·`:152-153`(상한) · 계획 위험 K14·K15 · Docker rootless troubleshoot·tips 문서 |
| **왜 아직 확인이 안 됐나** | 서버 파일·데몬은 저장소 밖이다. CI 는 compose 설정에 값이 있는지까지만 본다 |
| **확인 방법** | L4 — 런북 U3(`docker info` 의 `Cgroup Driver: systemd`·`Cgroup Version: 2`, `cgroup.controllers` 에 `memory pids`), L4-11(`docker inspect` 가 0 이 아닌 값), L4-12(`LogConfig` 가 `json-file` 20m×10), L4-11 ④(`docker stats` 실측 메모리 — 상한 조정 근거) |
| **틀렸을 때 영향** | 상한이 조용히 없어 web 의 메모리 폭주가 공유 호스트의 postgres·tailscaled 를 끌고 갈 수 있다. 반대로 상한이 실사용보다 낮으면 OOM 재시작이 반복된다(K14, Next-on-Bun 메모리 미실측) |
| **상태** | **확인됨(문제 없음)** (2026-12-19, 운영 서버). cgroup v2 + systemd 이고 `cgroup.controllers` 가 `cpu memory pids`, `docker inspect` 에서 다섯 컨테이너의 메모리·pids 상한과 `json-file 20m × 10` 이 모두 걸려 있었다(런북 8-5절). I/O 상한(`io.max`)은 위임되지 않지만 이 프로젝트는 쓰지 않는다 |

## R-10 — gitleaks·Trivy 의 첫 CI 실행 결과

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | ① gitleaks 가 새 시험·CI 상수(`apps/api/test/live-env.test.ts:15-20` 의 `dummy0password` 가 든 DB URL 더미, `build.yml:40-46` 의 `ci-dummy-value`)를 비밀로 보고하는지. 같은 사정으로 `routes.test.ts` 한 줄이 허용 목록에 오른 선례가 있다(`.gitleaks.toml`). `OAUTH_STATE_SECRET` 더미는 단일 문자 반복(`build.yml:48`, `live-env.test.ts:23`)으로 바꿨다. ② Trivy 가 베이스·nginx 이미지에서 높음 이상·수정판 있는 취약점을 내 푸시를 막는지 |
| **근거** | `.github/workflows/build.yml:111-124`(`nginx-scan` 잡 — nginx 이미지 스캔)·`:198-207`(앱 이미지 스캔)·`:40-48` · `.gitleaks.toml` 허용 목록(경로와 줄 AND) · bugfinder·impact 의 미확인(gitleaks 도구 없음) |
| **왜 아직 확인이 안 됐나** | gitleaks·Trivy·Docker 가 리뷰 호스트에 없었다. 엔트로피 판정은 규칙마다 달라 손으로 판정하지 못한다 |
| **확인 방법** | L3 — PR 의 `ci`(`secret-scan` PR 범위 단계)와 `build`(**`nginx-scan` 잡**의 nginx 이미지 스캔, `image` 잡의 앱 이미지 Trivy 단계) 첫 결과. nginx 스캔은 2026-12-19 이후 `config-check` 가 아니라 `nginx-scan` 잡에 있다. nginx CVE 가 나오면 `config-check` 는 초록이고 `nginx-scan` 만 빨강이며 푸시만 막힌다(`PUSH_ALLOWED`, `:145`). 머지 후 main 의 `secret-scan` 전체 이력 단계는 런북 L4-9 |
| **틀렸을 때 영향** | gitleaks 가 걸리면 `ci` 가 빨강이라 머지가 막히고, 고치는 커밋을 더해도 이력에 남은 커밋 때문에 허용 목록이 다시 필요하다. Trivy 가 걸리면 main 푸시가 막혀 이미지가 생기지 않는다(계획 K16 — 베이스 digest 를 올리는 PR 이 해법) |
| **상태** | **확인됨** (2026-12-19). ① gitleaks: PR #28 과 `main`(`b98c34b`) 의 `secret-scan` 이 "140 commits scanned, no leaks found" 로 통과했다. ② Trivy: PR 첫 `build` 에서 **실제로 걸렸다** — nginx(busybox 3건)·`oven/bun`(Debian 14건)·server 이미지의 Go `tsc`(20건). `apt-get upgrade`·`tsc` 제거·만료일 있는 `.trivyignore` 로 고쳤고 이후 `build` 가 통과했다([TD-18](tech-debt.md) 18-14). `nginx-scan` 분리는 의도대로 동작했다(nginx 가 실패해도 앱 이미지는 빌드·스모크·스캔됨) |

## R-11 — `load: true` 이미지의 `docker tag`·`push`

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | 푸시 단계는 다시 빌드하지 않고 로컬에 실린 `pf-<name>:ci` 에 태그를 달아 올린다. buildx 의 docker-container 드라이버에서 `load: true` 로 실린 이미지를 같은 잡의 뒤 단계가 `docker tag`·`docker push` 할 수 있다고 가정한다 |
| **근거** | `.github/workflows/build.yml:151-162`(`load: true`, `:157`)·`:215-222`(푸시) · 스모크가 같은 `$LOCAL_TAG` 로 `docker run` 하므로 실릴 가능성이 높다는 판단(추측) |
| **왜 아직 확인이 안 됐나** | 푸시는 main 에서만 실행되고 `nginx-scan` 이 성공했을 때만 열린다(`PUSH_ALLOWED`, `:145`). 머지 전에는 검증할 수단이 없는 구조다 |
| **확인 방법** | L3 — main 머지 직후 `build` 실행의 푸시 단계. GHCR 에 `sha-<7자>`·`main` 태그가 두 패키지(`pf-server`·`pf-web`) 모두에 생겼는지 |
| **틀렸을 때 영향** | 이미지가 생기지 않는다. 서버는 이전 태그로 남고 실패가 CI 에서 시끄럽게 드러나 국소적이다. 고치는 방법은 fix-forward PR |
| **상태** | **확인됨(문제 없음)** (2026-12-19). `main`(`b98c34b`) 의 `build` 푸시 단계가 `sha-08c2695`(태그 이름은 빌드 당시 해시)·`main` 태그를 두 이미지 모두에 올렸다(`image (server)` 로그의 `digest: sha256:9e28e1e6…`). 서버는 같은 태그를 공개 GHCR 에서 로그인 없이 받아 기동했다. 이미지는 스모크·Trivy 를 거친 바로 그 로컬 이미지를 태그만 달아 올린 것이다 |

## R-12 — proxy matcher 의 접두 일치 (사이클 2 M-1)

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | matcher 의 제외 패턴 `(?!api|healthz|...)` 에 단어 경계가 없어 `/api-guide`·`/apiary`·`/metrics-page` 같은 경로도 CSP 주입에서 빠진다. 의도는 `/api` 세그먼트 제외로 보인다 |
| **근거** | `apps/web/src/proxy.ts:17` |
| **왜 아직 확인이 안 됐나** | 현재 라우트(`/`·`/healthz`)에는 해당 경로가 없어 지금 결과에는 영향이 없다. 새 페이지가 생길 때만 드러난다 |
| **확인 방법** | 새 라우트를 만들 때 경로 하나로 응답 헤더에 CSP 가 오는지 본다. 고친다면 `api(/|$)` 식으로 좁히고 `csp.test.ts` 에 경계 표본을 더한다 |
| **틀렸을 때 영향** | 접두가 겹치는 새 페이지가 CSP 헤더 없이 나간다(보안 헤더 범위) |
| **상태** | **확인됨(결함 → TD-18 18-13)** (2026-12-19). `verify:local` 의 browser 단계가 `/apiary` 를 요청해 상태 404 에 CSP 헤더가 없음을 관측했다(로컬 standalone, 관측만). 현재 라우트에는 영향이 없다. `apps/web/src/proxy.ts` 는 로그인 경로 보호 대상이라 이번 런이 고치지 않았다(ANSWERS A9) |

## R-13 — 인라인 스타일·스크립트의 nonce (사이클 2 M-2·M-3)

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | CSP 는 `script-src`·`style-src` 에 nonce 를 쓰고 `unsafe-inline` 을 두지 않는다. Next 가 내는 인라인 `<style>` 과 모든 `<script>` 에 nonce 가 실제로 붙는지, 브라우저가 위반을 내지 않는지 |
| **근거** | `apps/web/src/lib/csp.ts`(`buildCsp`) · `apps/web/src/proxy.ts`(요청·응답 헤더에 같은 CSP) · `scripts/live-check.ts` `checkRoot`(모든 `<script>` nonce 부착과 `x-nextjs-cache` 부재를 본다) |
| **왜 아직 확인이 안 됐나** | 실제 Next 출력에 달려 있고 서버·브라우저 없이는 확인되지 않는다. 구현은 로컬 standalone 에서 `live-check` web 항목이 통과했다고 신고했고 브라우저 콘솔은 본 적이 없다 |
| **확인 방법** | L4 — 런북 L4-2(`bun run live:check` 3회 통과)와 L4-4(개발자 도구 콘솔의 `Content Security Policy` 위반 0, 메뉴가 "확인하는 중"에서 바뀜) |
| **틀렸을 때 영향** | 스타일이 막히면 화면이 깨지고 스크립트가 막히면 로그인 메뉴가 "확인하는 중…"에서 멈춘다. 해결을 위해 `unsafe-inline` 을 넣고 싶어지는 압력이 생긴다 |
| **상태** | **확인됨(문제 없음 — 로컬 브라우저와 운영 브라우저)** (2026-12-19). `verify:local` 의 live 단계 `nonce` 항목이 같은 URL 10회 응답의 nonce 가 전부 다르고 모든 `<script` 에 nonce 가 붙음을 확인했고, browser 단계 ⓐ(실제 익명 홈)가 Edge 콘솔의 CSP 위반 0건과 메뉴 문구를 확인했다. 운영(2026-12-19)에서도 nginx 를 거친 `live:check` 의 `nonce` 가 통과했고(L4-2b) 데스크톱 브라우저 콘솔에 CSP 위반이 없었다(L4-4) |

## R-14 — `live-check.test.ts` 의 실행 기록 없음 (사이클 2 M-4)

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | `scripts/live-check.test.ts` 13건은 손계산으로는 전부 통과인데 어떤 실행 결과 파일에도 포함되지 않았다 |
| **근거** | `scripts/live-check.test.ts`(untracked) · 구현 r2 의 `bun test` 15 pass 는 `apps/web/test` 두 파일 범위이고 이 파일을 담지 않는다(`bun test` 1197 pass 는 r1 전체 실행) |
| **왜 아직 확인이 안 됐나** | 리뷰가 받은 실행 로그(run-3)에 포함되지 않았다. 구현 r1 의 전체 `bun test` 에는 포함됐을 가능성이 있으나 그 기록에서 파일별로 확인하지 않았다(`확인 필요`) |
| **확인 방법** | L2 — `bun test scripts/live-check.test.ts` 한 번(`SWC_NATIVE_BINDING_CACHE` 와 무관) |
| **틀렸을 때 영향** | 실패한 시험이 CI 에서야 드러난다. `live-check.ts` 는 공개 주소 확인 도구라 시험이 어긋나면 L4-2 의 판정 신뢰가 흔들린다 |
| **상태** | **확인됨(문제 없음)** (2026-12-19). 계획 시점 실측 `bun test scripts/live-check.test.ts modules/identity/test/unit/complete-github-login.test.ts apps/web/test` 가 종료 코드 0, 51 pass·0 fail 이었다. 이 파일이 루트 `bun test` 에 포함됨은 `bunfig.toml` 의 `pathIgnorePatterns`(`**/test/integration/**`·`**/scripts/secret-scan/**` 둘뿐)로 확인했고, `verify:local` l2 의 루트 `bun test` 는 1456 pass·0 fail 이었다. 파일별 결과는 그 로그에 없다. 시험 수 "13건" 은 직접 세지 않았다 |

## R-15 — 로그아웃 배선 회귀가 시험에 안 잡힌다 (사이클 2 M-6)

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | 로그아웃 요청은 `signOut`(`lib/me.ts`)으로 떼어 시험한다(2026-12-25). `auth-menu.tsx` 와 `useMe` 가 그 함수를 실제로 쓰는지는 시험하지 않는다. 누가 훅이나 컴포넌트에서 인라인 `fetch` 로 되돌려도 시험은 초록이다 |
| **근거** | `apps/web/src/hooks/use-me.ts`(`signOut(browserApi())`) · `apps/web/src/components/auth-menu.tsx`(`useMe`) · `apps/web/test/me.test.ts` 의 `signOut` 시험 · `scripts/verify-local/browser.ts`(로그아웃 문구가 보이는지만 보고 누르지 않는다) |
| **왜 아직 확인이 안 됐나** | 훅·컴포넌트 시험은 렌더 도구가 필요해 뺐다. 도입 여부는 웹 시험 보강(TD-17)에서 정한다 |
| **확인 방법** | L4 — 런북 L4-3 의 로그아웃 클릭 경로(`/api/me` 가 `anonymous` 로 돌아옴). 구조적으로 닫으려면 렌더 시험 도구를 들인다 |
| **틀렸을 때 영향** | 운영에서 로그아웃이 400 으로 실패한다(사이클 1 에서 실제로 난 결함과 같은 모양). 배선 회귀가 사람의 L4 로만 드러난다 |
| **상태** | **미확인** — 운영에서 로그아웃 클릭이 실제로 동작함은 확인했다(2026-12-19, 로그인 → 로그아웃 반복). **(2026-12-25)** 요청 쪽은 `signOut` 시험으로 닫았다. 남은 것은 *누가 인라인 `fetch` 로 되돌려도 시험이 잡는가* 이고, 그 배선 시험은 없다. **(2026-12-28)** 로그아웃이 성공하면 화면을 새로고침한다(`auth-menu.tsx` 의 `window.location.reload`). 이 배선도 브라우저 장면이 누르지 않는다. 닫으려면 [TD-17](tech-debt.md) 의 웹 시험 보강과 함께 정한다 |

## R-16 — `arch` 계열 검사의 swc 로딩 실패 원인

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | 이 호스트(win32)에서 `arch`·`check-cqrs`·`check-purity` 가 `@swc/core` 네이티브 바인딩 로드에 실패한다. 이번 변경 때문인지(`bun install` 부작용) 환경 문제인지 확정하지 못했다 |
| **근거** | 구현 검증 로그 `arch.log:9-10`(사이클 1·2 같음) · 영향분석 r2: win32 바인딩 1.16.22 가 설치돼 있어 "바인딩 부재" 가설은 맞지 않았고 원인은 미확정, 이번 diff 가 `@swc/core` 줄을 바꾸지 않아 무관하다는 판단은 유지 · `docs/domains/tech-debt.md` 12-5 의 `SWC_NATIVE_BINDING_CACHE` 우회 |
| **왜 아직 확인이 안 됐나** | 호스트 설치 상태 조사가 이번 런의 범위가 아니었다. 같은 가드는 CI(Linux)에서 돈다 |
| **확인 방법** | L2 호스트 조사 — `SWC_NATIVE_BINDING_CACHE` 없이 `bun run arch` 를 돌려 오류 전문을 보고, `node_modules/.bun` 의 `@swc+core-win32-x64-msvc` 디렉토리와 버전을 대조한다. CI 의 `arch`(B8-web·purity·unresolvable 판정 포함)가 웹 판정의 첫 실행이다 |
| **틀렸을 때 영향** | `apps/web` 이 경계 규칙 B8·B9·순수성 검사를 로컬에서 통과하는지 이 호스트에서는 알 수 없다. CI 가 빨강이면 그제야 드러난다 |
| **상태** | **미확인(이 PC 환경)** (2026-12-19). 이 PC 에서 `bun run arch` 는 `SWC_NATIVE_BINDING_CACHE` 를 줘도 `Failed to load native binding` 으로 실패한다(`@swc/core-win32-x64-msvc@1.16.22` 는 설치돼 있다). 로드 시도별 오류(`loadErrors`)는 확보하지 못해 원인은 확정하지 못했다. **CI 의 `arch` 잡은 `main` 에서 통과**해서 저장소의 `arch` 검사 자체는 유효하고, 이 PC 의 `bun test` 에서 `arch`·`check-cqrs`·`check-purity` 가 실패하는 것은 호스트 환경 문제로 남는다([TD-18](tech-debt.md) 로 올리지 않았다) |

## R-17 — 빈 `loginError` 값의 안내 (사이클 1 M-1)

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | `?loginError=`(값이 빈 문자열)로 들어오면 "로그인에 실패했습니다" 안내가 뜬다. 주석 "값이 없으면 문구도 없다"를 빈 값까지 포함하는 뜻으로 읽으면 결함이다 |
| **근거** | `apps/web/src/lib/me.ts:37-42`(`null` 만 문구 없음, `""` 는 일반 실패 문구) · api 는 빈 값을 내지 않는다(`identity-routes.test.ts` 의 `loginError` 단언은 `user_denied` 뿐) |
| **왜 아직 확인이 안 됐나** | 동작은 코드로 확인됐지만 의도가 확정되지 않았고 영향이 작아 사이클에서 닫지 않기로 했다. 사용자가 손으로 만든 주소 말고는 이 입력이 오지 않는지는 실서버에서 보지 않았다 |
| **확인 방법** | 의도를 정한 뒤 `""` 를 `undefined` 로 접는 한 줄과 시험 하나. L4 에서는 `/?loginError=` 로 접속해 본다 |
| **틀렸을 때 영향** | 낮다. 직접 만든 주소에서 거짓 실패 안내가 뜰 뿐이다 |
| **상태** | **미확인** — `?loginError=`(빈 값)이 실패 안내를 띄우는 동작이 의도인지는 정하지 않았다. api 는 빈 값을 내지 않아 방문자가 이 경로를 만날 일이 없다. 정하면 `""` 를 `undefined` 로 접는 줄과 시험 하나로 닫는다 |

## R-18 — 로그인 거절 복귀 경로의 `/.//evil.com` 정규화 (사이클 1 M-4, 범위 밖 보안)

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | 로그인 거절 시 `returnTo` 에 `loginError` 쿼리를 붙이는 `withDeniedQuery` 가 `new URL` 로 다시 파싱한다. 입력이 `/.//evil.com` 이면 경로가 `//evil.com` 으로 정규화돼 프로토콜 상대 주소로 열릴 수 있다. 앞단의 `returnTo` 정화기가 이 입력을 걸러내는지가 관건이다 |
| **근거** | `modules/identity/src/usecase/command/complete-github-login.ts:91-96` · 같은 코드를 알려진 결함으로 적은 과거 교육 문서(`docs/teaching/s2-3-logout-profile-20261212-0549.md`, 사이클 1 리뷰가 지목) |
| **왜 아직 확인이 안 됐나** | 이번 diff 가 바꾼 코드가 아니고 보안 성격이라 리뷰가 판정하지 않고 넘겼다. 공개 주소가 이 경로를 그대로 노출하게 된 것이 이번 런의 변화다. TD-15 의 15-5(정화기 시험 표본)와 이웃한 주제이나 같은 항목은 아니다 |
| **확인 방법** | L2 — `withDeniedQuery("/.//evil.com")` 의 반환값을 단언하는 시험 한 줄을 쓰고, 정화기를 통과하는 입력으로 거절 경로를 끝까지 태우는 사례를 `identity-routes.test.ts` 에 더한다. 정화기의 고정점 검사가 `/.//evil.com` 을 거부하면 이 경로에는 도달하지 못한다(확인 필요) |
| **틀렸을 때 영향** | 로그인 취소 직후의 리다이렉트가 외부 주소로 간다(오픈 리다이렉트). 쿠키·세션 탈취까지 직접 이어지지는 않는다 |
| **상태** | **확인됨(문제 없음)** (2026-12-19). 기존 시험 `modules/identity/test/unit/complete-github-login.test.ts` 가 `returnTo` 정화기에 `/.//evil.com` 을 넣으면 로그인 성공 경로에서 `/` 로 떨어지고(`:226-237`), 거절 경로에서도 `/.//evil.com`·`/%2e//evil.com`·`/..//evil.com` 이 모두 `/` 로 떨어짐(`:290-`)을 단언한다. 계획 시점 실측에서 이 파일이 통과했다. 정화기가 이 입력을 먼저 걸러 `withDeniedQuery` 의 재파싱에는 도달하지 못한다는 것이 이 시험들의 의미다. `withDeniedQuery` 만 떼어 단언하는 시험이 있는지는 확인하지 않았다 |

## R-19 — Bun 버전 차이와 `--frozen-lockfile`

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | 로컬 Bun 1.4.5 로 만든 `bun.lock` 을 CI 의 1.4.4 가 `--frozen-lockfile` 로 받아들이는지. 안 받으면 CI 전 잡이 설치 단계에서 실패한다 |
| **근거** | 구현 산출물의 점검하지 못한 것 · 계획 위험 K3 · `bun.lock`(워크스페이스 `@pf/web` 추가, kernel 2.1.0·protocol 0.1.2 로 맞춤) |
| **왜 아직 확인이 안 됐나** | CI 를 돌려야 알 수 있다 |
| **확인 방법** | L3 — PR 의 `ci` 첫 결과. 실패하면 Bun 1.4.4 로 다시 설치해 락파일을 만든다 |
| **틀렸을 때 영향** | 전 잡 실패. 락파일을 다시 만드는 비용뿐이다 |
| **상태** | **확인됨(문제 없음)** (2026-12-19). CI 의 Bun 1.4.4 가 `bun install --frozen-lockfile` 을 받아들였다(`100 packages installed`). 로컬 1.4.5 로 만든 `bun.lock` 이 그대로 통과했다. **(2026-12-25)** 고정 버전을 1.5.0 으로 올렸다. Linux 컨테이너(Bun 1.5.0)에서 `install --frozen-lockfile` 이 종료 코드 0 이었다. 1.5.0 에서의 CI 첫 결과는 확인 필요 |

## R-20 — 루트 `@types/node` 해석 변경

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | `apps/web` 추가의 부수 효과로 `bun.lock` 에서 루트 `@types/node` 가 26.6.11 에서 22.20.8 로 바뀌었다. 다른 패키지의 타입 검사·API 사용에 영향이 있는지 |
| **근거** | bugfinder 사이클 2 의 범위 밖 기록 · 구현 변경 문서(`@types/node` 추가 — Next 요구) |
| **왜 아직 확인이 안 됐나** | bugfinder 는 판정 범위 밖이라 보고만 했고, 구현의 `tsc` 통과(L1)가 있었을 뿐 실행 시점 영향(Node 타입에 의존한 API)을 따로 조사하지 않았다 |
| **확인 방법** | L1 — CI `check` 잡의 `tsc -b` 결과. 의도한 버전인지 `bun.lock` 의 해석 경로(`bun pm ls @types/node`)로 본다 |
| **틀렸을 때 영향** | 타입 검사 실패는 CI 에서 바로 드러나 낮다. 런타임 영향은 없다(타입만) |
| **상태** | **확인됨(문제 없음 — 로컬 typecheck)** (2026-12-19). `verify:local` l1 의 `bun run typecheck` 가 종료 코드 0 이었다. CI `check` 잡의 `tsc -b` 가 같은 결과를 내는지와 `bun pm ls @types/node` 로 본 해석 경로는 확인하지 않았다 |

---

## R-21 — rootless 컨테이너가 bind mount 한 디렉터리를 읽지 못함

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | rootless 데몬에서 컨테이너의 비특권 사용자(nginx uid 101)는 호스트에서 `pf` 가 아닌 subuid 로 보인다. 마운트한 **디렉터리**의 호스트 권한이 `750` 이면 읽지 못한다 |
| **근거** | 서버에서 `curl --create-dirs` 로 반입한 `~/pf/infra/nginx/conf.d` 가 `drwxr-x---` 였다. `docker exec pf-proxy-1 ls /etc/nginx/conf.d/` 가 `Permission denied`, `nginx -T` 에 `listen`·`server` 가 없었다 |
| **왜 아직 확인이 안 됐나** | 로컬(WSL root 데몬)·CI 는 uid 매핑이 없어 드러나지 않았다. `nginx.conf` 는 파일 마운트라 읽혔고 `nginx -t` 가 통과해 설정 오류로 보이지 않았다 |
| **확인 방법** | 서버에서 `docker exec pf-proxy-1 ls -la /etc/nginx/conf.d/` 에 `pf.conf` 가 보이고 `/nginx-health` 가 200 |
| **틀렸을 때 영향** | proxy 가 `unhealthy` 로 뜨고 사이트가 열리지 않는다. 설정 파일에 비밀이 없어 읽기를 열어도 노출은 없다 |
| **상태** | **결함 확인 후 해소**(2026-12-19). `chmod 755 ~/pf/infra/nginx/conf.d` 후 `pfc restart proxy` 로 healthy. 런북 U4 에 단계를 넣었다. 새 bind mount 디렉터리를 더할 때 같은 확인을 한다 |

---

## R-22 — 커밋이 없는 동안 새 저장소 권고를 알 수 없다

| 칸 | 내용 |
|---|---|
| **무엇이 의심인가** | `check:advisories` 는 `ci.yml` 의 `audit` 잡이라 PR 과 `main` 푸시 때만 돈다. 커밋이 없는 기간에 공개된 권고는 운영 중인 이미지에 해당해도 알림이 없다 |
| **근거** | `.github/workflows/ci.yml` 의 `on:`(`pull_request`, `push` to `main`) · `audit` 잡. 주기 실행은 넣지 않기로 했다(사용자 결정, 2026-12-25) |
| **왜 아직 확인이 안 됐나** | 새 권고가 언제 나올지는 미리 알 수 없다 |
| **확인 방법** | 커밋이 오래 없었으면 개발 PC 에서 `bun run check:advisories` 를 손으로 돌린다 |
| **틀렸을 때 영향** | 취약한 버전이 다음 PR 까지 공개 주소에서 돈다 |
| **상태** | **미확인** — 사용자가 PR 에서만 검사하기로 하고 이 빈틈을 감수했다(2026-12-25) |

---

## 확인된 항목

| ID | 의심 | 확인 방법·날짜 | 결과 |
|---|---|---|---|
| (사이클 2 M-5) | `bun install --filter` 를 이 Bun 이 지원하는가 | bugfinder X-1, `bun install --help` | 지원 확인(옵션 목록에 `-F, --filter`, 종료 0). Docker 빌드 안의 동작은 R-4 로 남는다 |
| R-4 | Docker 빌드 안의 `bun install --filter '!@pf/web'` | 2026-12-18T18:27Z `verify:local --images`(WSL docker 29.1.3, 미커밋 작업 트리) | 문제 없음 — server 이미지 빌드 통과, 세 진입점 설정 없이 종료 코드 78. CI `image` 잡은 아직 |
| R-5 | Next standalone 의 Docker 이미지 완결성 | 같은 실행 | 문제 없음 — web 이미지 기동, `/healthz` 200, CSP nonce. 정적 자산·하이드레이션은 L4-4 |
| R-6 | web 이미지의 우아한 종료 | 같은 실행 | 문제 없음 — `docker stop -t 15` 1초·종료 코드 143. WSL 데몬은 rootless 가 아니다(L4-7 이 운영 값) |
| R-12 | proxy matcher 의 접두 일치 | 같은 실행의 browser 단계 | **의심이 사실로 확인됨** — `/apiary` 404 에 CSP 헤더 없음. TD-18 18-13 으로 옮김 |
| R-13 | 인라인 스타일·스크립트의 nonce | 같은 실행의 live·browser 단계 | 문제 없음(로컬) — nonce 10회 전부 상이·모든 `<script` 에 부착, 콘솔 CSP 위반 0. 운영 브라우저도 확인(2026-12-19 L4-4 — 콘솔 CSP 위반 없음, 메뉴 정상 동작) |
| R-14 | `live-check.test.ts` 실행 기록 | 계획 시점 `bun test`(51 pass·0 fail 묶음)·`verify:local` l2 루트 `bun test` 1456 pass | 문제 없음 |
| R-18 | `/.//evil.com` 정규화 | `complete-github-login.test.ts:226-237`·`:290-` 시험 통과(계획 시점) | 문제 없음 — 정화기가 `/` 로 떨어뜨린다 |
| R-20 | 루트 `@types/node` 해석 변경 | 같은 실행 l1 `bun run typecheck` 종료 0 | 문제 없음(로컬). CI `check` 는 아직 |
