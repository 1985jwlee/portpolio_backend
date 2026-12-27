# 기술 스택

이 프로젝트가 **무엇으로 만들어지는지**의 정본. 왜 그렇게 정했는지는 [ADR-022](../adr/ADR-022-tech-stack-definition.md)와 각 ADR 에 있다.
버전은 **2026-11-04 조사 기준**이다. 구현을 시작할 때 다시 확인한다(§12).
이 문서의 "상태" 열은 셋이다.

| 상태 | 뜻 |
|---|---|
| **확정** | 사용자가 정했거나 근거가 충분해 더 확인하지 않는다 |
| **관문부** | 선택은 정했지만 **공식 근거가 부족해** 구현 초기 관문(§11)을 통과해야 확정된다. 실패 시 대안이 정해져 있다 |
| **스파이크** | 후보만 정했고 구현 초기 비교 시험으로 고른다 |

## 1. 선택 원칙

1. **하나의 언어(TypeScript)와 하나의 타입 체계**로 서버·클라이언트·스키마를 잇는다(ADR-004). 다른 언어는 필요가 증명될 때만 쓴다(§10).
2. **무료 자원의 풋프린트**: 집 PC 한 곳(Oracle Always Free 는 신용카드가 없어 미추진, 2026-11-05)에서 상시 돌아야 한다. 컨테이너 수와 메모리가 선택의 기준이다.
3. **공식 근거가 있는 것을 기본으로, 근거가 부족한 것은 관문으로** 확인한다. 조사가 못 채운 곳을 취향으로 채우지 않는다.
4. 같은 이미지·같은 설정 계약으로 **집 PC(라이브) / k3d(검증)** 를 지원한다. Oracle 은 선택적 후속(현재 미추진)이다(ADR-002).

## 2. 런타임·언어

| 영역 | 선택 | 버전 | 상태 | 비고 |
|---|---|---|---|---|
| 언어 | TypeScript (엄격 모드) | 7.0.2 (2026-11-16 재조회) | 확정 | `typescript-master` 규약: `any`·`as` 남용 금지, 에러 처리 패턴 · 사용법은 Bun 문서 [TypeScript 6 and 7](https://bun.com/docs/typescript-6) — `types` 기본값이 빈 목록이라 단위 tsconfig 에 `types` 를 명시한다 |
| 런타임 | **Bun** | 1.5.0 (2026-12-25 에 1.4.4 에서 올림, 서버·웹 이미지 포함) | 확정 | api·ws-gateway·worker·**web** 모두 Bun 으로 실행 |
| 패키지 관리·스크립트 | Bun (`bun.lock`) | — | 확정 | 저장소 도구도 TypeScript(Bun) |
| 컨테이너 베이스 | `oven/bun` (`1.4-alpine` 또는 `slim`) | 1.4 | 확정 | amd64·arm64 제공 |

> web(Next.js)을 Bun 으로 실행하는 것은 **Next 공식 보증이 없다**(Next 공식 요구는 Node ≥ 20.9). 사용자가 선택했고(ADR-022) 관문 G3 로 확인한다. 실패 시 web 만 Node 22 LTS 로 바꾼다.

## 3. 백엔드

| 영역 | 선택 | 버전 | 상태 | 비고 |
|---|---|---|---|---|
| HTTP·WebSocket 프레임워크 | **ElysiaJS** | 1.4.34 | 확정(`apps/api` 가 의존, S1-7) | 의존: `@sinclair/typebox` ≥ 0.34 < 1 — 설치된 0.34.52 와 겹쳐 사본이 하나다 |
| 입력 검증 | TypeBox (Elysia 내장 방식) | `@sinclair/typebox` **0.34.52 고정**(S1-9, `packages/protocol`) | 확정 | 메시지 스키마의 정본은 `packages/protocol`. 별도 설치한 `@sinclair/typebox` 0.34 를 Elysia 라우트에 그대로 쓸 수 있음(실측). `typebox` 1.x 는 Elysia 1.4.30 peer 범위(`< 1`) 밖이라 쓰지 않는다. 스키마에 `discriminator` 옵션은 넣지 않는다(비표준 키). 브라우저는 `Value.Check` 만(약 13.9KB gzip) — `TypeCompiler` 는 22KB 이고 `new Function` 때문에 CSP 위험(미확인) |
| WebSocket | **`Bun.serve`(ws-gateway, ADR-053)** — REST(api)는 Elysia | — | **관문부 G2** | 백프레셔 `backpressureLimit` 기본 16MB, `idleTimeout` 기본 120초. 다수 연결 장시간 안정성은 근거 부족. 느린 소비자 차단은 설정 위치에 따라 동작이 갈려(Elysia 라우트 옵션 무시) 직접 시험·구현(ADR-022 측정) |
| 구조 | 모듈러 모놀리스, domain·service·usecase, CQRS, outbox/inbox | — | 확정 | ADR-001·018·019·020·021 |
| 인증 | **직접 구현**: GitHub OAuth(`state` + PKCE S256 — GitHub 공식 문서로 지원 확인, 2026-11-05, 06-auth §3), 세션은 우리 `identity.session`(토큰 해시 저장) | — | 확정 | Arctic 은 2026-07 deprecated, Better Auth 는 해시 저장 여부 불명 |
| 속도 제한 | nginx `limit_req`(접속 주소별) + 앱(세션별) | — | 확정 | 이중. 접속 주소 정규화는 G7 |
| 설정 | 환경 변수 단일 모듈(`packages/config`)에서 읽고 검증 | — | 확정 | 비밀값은 저장소에 두지 않음 |
| 로깅 | 구조화 JSON 로그 — **자체 구현**(`modules/observability`, 외부 로거 없음) | — | 구현됨(S1-11) | `LogContext`(`AsyncLocalStorage`)는 Bun 1.4.5 에서 await 경계 시험을 통과했다(`log-context.test.ts`). 지표 라이브러리와의 비교는 S7 |

## 4. 데이터

| 영역 | 선택 | 버전 | 상태 | 비고 |
|---|---|---|---|---|
| DB | **PostgreSQL** | 18.6 | 확정 | `uuidv7()` 내장. 공식 이미지 `18-alpine`(arm64 포함) |
| 구조 정본·마이그레이션 | **Drizzle** (스키마 + `drizzle-kit`) | drizzle-orm **0.45.x 고정**, drizzle-kit 0.31.x | 확정 | 1.0 은 아직 rc(마이그레이션 폴더 구조 변경). 안정화 후 업그레이드 |
| 마이그레이션 방식 | forward-only, 표현 불가 기능은 `generate --custom` raw SQL | — | 확정 | 부분 인덱스·확장 등 |
| DB 드라이버 | **Bun.sql**(Bun 내장) | Bun 1.4.4 | **G4 실측 통과(로컬)** | 전 항목 통과. LISTEN 전용 연결의 자동 재구독이 백엔드 종료·서버 재시작 모두에서 동작한 것은 Bun.sql 뿐(postgres.js 4.0.0 은 재시작 후 복구 못함 → 쓰려면 3.4.7 고정, pg 는 재구독 직접 구현). SQLSTATE 는 `err.code` 가 아니라 **`errno`** 문자열로 읽는다. 차선 `postgres@3.4.7` |
| 기본키 | uuid v7 | — | 확정 | 앱 생성(outbox 이벤트 id 를 트랜잭션 전에 알아야 함, ADR-017). DB 내장 `uuidv7()` 은 보조 |
| 캐시·스트림 | **Redis**(U8 확정 2026-11-05; Valkey 아님) | Redis 8.10 | **M1 에서 쓰지 않음**(포트 뒤 이음새만, ADR-024) | Phase 3 착수 시 최신 버전 라이선스 조건을 공식 문서로 확인. Streams 는 측정 합격선(ADR-031) 미달일 때만(U9). 클라이언트 후보 ioredis 등은 그때 |

## 5. 프론트엔드

> **web → api 호출**: `@elysiajs/eden` 1.4.9 (Eden Treaty), `elysia` 1.4.34 와 짝이다(업그레이드는 [TD-21](tech-debt.md)). 결정 [ADR-055](../adr/ADR-055-bff-eden-treaty.md)(2026-12-24). `apps/web` 에 설치해 쓰기 시작했고(2026-12-25, 브라우저 훅과 서버용 클라이언트), `check:advisories` 의 감시 대상이다. nginx 상류 전환은 남았다([TD-20](tech-debt.md) 20-3).

| 영역 | 선택 | 버전 | 상태 | 비고 |
|---|---|---|---|---|
| 프레임워크 | **Next.js (App Router)** | 16.5.3 | 확정 | `output: 'standalone'`, 모노레포라 `outputFileTracingRoot` 설정 |
| UI 라이브러리 | React | 19.3.1 | 확정 | |
| 실행 | Bun | — | **관문부 G3** | 위 §2 경고 |
| 스타일 | **Tailwind CSS 4** + **shadcn/ui** | 4.3.4 / CLI 4.23 | 확정 — **현재 미사용**(2026-12-28, DV-088) | 지금 `apps/web` 은 토큰(`styles/tokens.css`) + 일반 CSS 다. 아래는 채택 설계: CSS 우선 설정(`@theme`) |
| 서버 상태 | **TanStack Query** | 5.108.11 | 확정 — 사용 중 | 서버 컴포넌트에서 prefetch → dehydrate/hydrate. Server Action 을 `queryFn` 으로 쓰지 않음 |
| i18n | **next-intl** | 4.17.5 | 확정 — 사용 중(2026-12-28. 최소판에서는 미사용이었다, DV-072) | 경로 기반 ko/en, `[locale]` 하위, Next 16 의 `proxy.ts`. 접근성 자동 검사는 시험용 `axe-core` 4.14.1(루트 `package.json`) |
| WebSocket 클라이언트 | 브라우저 내장 `WebSocket` + **직접 재접속**(지수 백오프 + 무작위 지연, 순번 복구) | — | 확정 | ADR-014. 내장은 자동 재접속이 없다 |
| 3D (Phase 1-B) | three.js / React Three Fiber | — | 후속 | 클라이언트 전용(SSR 제외) |
| 자체 호스팅 주의 | 다중 인스턴스 시 `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`·`deploymentId`, 스트리밍은 프록시 버퍼링 끄기 | — | 확정 | 단일 인스턴스면 후자가 핵심 |

## 6. 진입·프록시·네트워크

| 영역 | 선택 | 버전 | 상태 | 비고 |
|---|---|---|---|---|
| 리버스 프록시 | **nginx** | `nginx:1.30-alpine`(digest 고정, `infra/compose/compose.live.yaml`·`build.yml` 의 `NGINX_IMAGE` 가 같은 값) | **관문부 G7**. 최소판 구현됨, 서버 실행 전 | 경로 라우팅·WebSocket·`limit_req`. TLS 는 Funnel 이 종료해 nginx 는 평문 로컬 포트로 받는다. `realip` 모듈이 소스 기본 빌드에 없어 **사용할 이미지에 포함됐는지 확인**(Funnel 의 클라이언트 IP 헤더는 G14 ④). Oracle 경로(선택적 후속, 미추진) TLS 자동화 방식은 Oracle 을 추진할 때까지 보류 |
| 노출(집 PC) | Tailscale Funnel (`tailscale funnel`, 호스트 서비스) | v1.38.3+ (요건) | **관문부 G14** | 모든 플랜 가능·베타. 포트 443·8443·10000, `*.ts.net` 하위만, TLS 는 PC 에서 종료(nginx 는 평문 로컬 포트). WebSocket 통과·대역폭·클라이언트 IP **미확인** |
| DNS·도메인 | 없음 — `<호스트>.<tailnet 이름>.ts.net` (사용자가 이름을 고를 수 없음, MagicDNS·HTTPS 인증서 필요) | — | 가정 A-035 | Cloudflare 무료 DNS(A-006)는 폐기 |
| K8s 진입(검증본) | Gateway API **v1.7.0**, 구현체 **Envoy Gateway** v1.9.3 | — | **관문부 G8** | WebSocket(HTTPRoute) 동작과 k3d 에서의 노출은 실측 |

## 7. 인프라·배포

| 영역 | 선택 | 버전 | 상태 | 비고 |
|---|---|---|---|---|
| 컨테이너 | Docker / Docker Compose | Docker 29.8 (로컬) | 확정 | 라이브는 Compose, 같은 이미지 |
| 로컬 K8s(검증) | **k3d** | 5.9.0 | 확정 | 로컬에 미설치 — 설치 필요 |
| 레지스트리 | GHCR | — | 확정 | |
| CI | GitHub Actions | — | 확정 | amd64·arm64 **네이티브 러너 각각 빌드 후 매니페스트 병합**. arm 러너는 공개 저장소에서 무료(비공개는 과금) → 저장소 공개 전제(A-003) |
| 배포 방식 | 호스트가 이미지를 가져가는 pull | — | 확정(세부 미결) | 가져오는 주기·트리거는 구현 시 |
| 호스팅 | 집 PC 단일 호스트(+Tailscale Funnel), 백엔드·web 모두. Oracle 은 선택적 후속(미추진, 카드 없음) | — | 확정 | ADR-003 |
| 서버 중단 대체 페이지 | 별도 주소 정적 호스팅(Cloudflare Pages `*.pages.dev` 또는 GitHub Pages — 후보, 미확정) + **수동 전환** | — | **Proposed** (Worker 절체·G13 은 도메인 확보 시 후속) | design/16, FR-122 |

## 8. 관측·부하

| 영역 | 선택 | 버전 | 상태 | 비고 |
|---|---|---|---|---|
| 지표 수집 | **Prometheus** | 3.15.1 | 확정 | |
| 대시보드 | **Grafana** | 13.3.0 | 확정 | |
| 공개 방식 | **Public dashboards 우선** | — | **G6 로컬 통과** | `GF_SECURITY_ALLOW_EMBEDDING=true` + 익명 접근 off 로 임베드 확인(§11.1). **후퇴안 없음** — 익명 Viewer 는 임의 PromQL 이 열려 부적합, 실패 시 링크/스크린샷으로 대체 |
| 앱 지표 라이브러리 | 후보: prom-client / OpenTelemetry(`@elysiajs/opentelemetry` 1.4.11) | — | **스파이크 G5(부분 실측)** | prom-client 15.1.3 이 Bun 1.4.4 에서 Registry·Counter·Histogram·`/metrics` 동작. 단 `nodejs_gc_duration_seconds` 는 샘플 없음, `nodejs_eventloop_lag_seconds` 는 항상 0, `nodejs_active_handles` 류는 무의미 → 이벤트 루프는 `nodejs_eventloop_lag_{max,p99}_seconds` 로 본다 |
| 부하 시험 | **k6** | 2.3.0 | 확정 | Docker(`grafana/k6`)로 실행, Arm 이미지 지원은 미확인 |

## 9. 개발 도구·품질

| 영역 | 선택 | 버전 | 상태 | 비고 |
|---|---|---|---|---|
| 모노레포 | **Bun 워크스페이스 단독** | — | 확정 | Turborepo 는 빌드가 느려질 때 추가 |
| 경계 검사 | **dependency-cruiser** | 18.7.2 | 확정 | 계층·패키지 규칙(`domain ↛ service` 등)은 이 도구의 규칙(`.dependency-cruiser.cjs`), **CQRS(B3)는 정규식이 아니라 스키마 객체 기준 `scripts/check-cqrs.ts`**(design/01 §5), 시간·환경·쓰기 규칙은 `scripts/check-purity.ts`(swc AST 노드 판정). 셋을 `bun run arch`(`scripts/arch.ts`)가 한 번에 돌리고 위반이면 종료 1(CI 배선은 S1-6) · **구문 분석은 swc 다**(`options.parser: "swc"`, devDependency `@swc/core` 1.16.22) — TypeScript 를 거치지 않으므로 두 번째 TS 가 없다(S1-5 사용자 결정). **TypeScript 7.0.x 는 JS API 가 없어 dependency-cruiser 의 typescript 트랜스파일러가 꺼지고**(18.7.2 의 지원 범위 `typescript >=2.0.0 <7.0.0`, 18.8.0 베타는 `>=7.1.0 <8.0.0`), **swc 가 없으면 `.ts` 를 0건 검사하고 종료 0 이다**(참고값(재현 불가) — 재현 스크립트·원시 결과가 저장소에 없다. 커밋된 근거는 `depcruise --info` 의 지원 범위와 `scripts/arch.test.ts` 의 T8, 관측일 2026-11-16). 그 0건 통과는 `bun run arch` 의 비공허성 가드(독립 열거 ⊆ 결과 로컬 소스, 0 이면 실패)가 막는다 · `@swc/core` 의 postinstall 은 Bun 이 막지만 바이너리가 optional 패키지로 와 동작한다(신뢰 등록 안 함) · 실행은 Bun 으로만 한다(CLI 를 시스템 node 25.1.0 으로 부르면 engines 검사로 종료 1) · **재검토 조건**: `scripts/arch.test.ts` 의 카나리 T8(typescript 트랜스파일러 가용성)이 뒤집힐 때(TS 7.1+ 와 dependency-cruiser 18.8+ 호환) swc 를 계속 둘지 본다 |
| 린트·포맷 | **Biome** | 2.6 | 확정 | **계층 검사는 못 한다**(`noRestrictedImports` 는 임포트하는 쪽을 구분하지 못함) → 위 도구가 맡는다 · 설정의 `$schema` 는 설치본(`./node_modules/@biomejs/biome/configuration_schema.json`)을 가리킨다 — 공개 URL 은 설치 버전과 어긋난다(S1-1) |
| 단위·통합 시험 | **`bun test`** | Bun 내장 | 확정 | `mock.module` 지원. 가짜 타이머 지원 여부는 미확인 → 시계는 포트로 주입(ADR-019) |
| DB 통합 시험 | CI 의 compose 서비스(실제 Postgres) | — | 확정 | Testcontainers 는 Bun 호환 확인 후(**G9**, 선택) |
| E2E | **Playwright** | 1.64.1 | 채택(Bun 동작 확인) — 아직 E2E 시험은 없다 | `bun add -d @playwright/test` + `bunx playwright install chromium`(브라우저 약 150MB를 CI 에서 받음) |
| 스크린샷·로컬 브라우저 확인 | **`playwright-core`** + 이 PC 에 설치된 **Edge**(`channel: "msedge"`) | 1.66.1 | 사용 중(DV-066) | 소개용 스크린샷(`bun run screenshots`)과 `verify:local` 의 browser 단계. 러너·chromium 다운로드를 쓰지 않는다. Edge 는 자동 갱신돼 Playwright 버전과 벌어질 수 있다. CI 감사(`bun audit`) 범위 밖이다 |
| 로컬 Postgres·이미지 확인 | **WSL2 의 docker**(Windows 개발 PC) | docker 29.1.3(관측) | 사용 중 | `verify:local` 은 일회용 compose 프로젝트 `pf-localverify`(호스트 55434)에서만 DB 를 올리고 지운다. 사람의 dev DB(55432)는 따로다 |
| 비밀 스캔(로컬) | **gitleaks** | 8.30.1(CI 와 같은 릴리스) | 이 PC 에 미설치 | `ops-log:issues --apply` 의 전제(버전이 다르면 거절). 설치는 사람 몫(런북 8-4절) |
| 이미지 스캔 | **Trivy**(CLI 릴리스 바이너리) | 0.77.0 | 사용 중(CI) | `build.yml` 의 `nginx-scan`·`image` 잡. 체크섬 검증 후 설치, 서드파티 액션 없음 |
| 타입 검사 | `tsc -b --noEmit` | 7.0.2 | 확정 | CI 필수 |

## 10. M1 에서 쓰지 않는 것

이 엔진의 언어별 역할 표에는 Go·Rust·Python·C#·C++ 가 있지만, **M1 에는 필요가 증명되지 않아 쓰지 않는다.**

| 언어 | 쓸 수 있는 시점 | 조건 |
|---|---|---|
| Go | ws-gateway 대체 | 관문 G2 실패 시 |
| Python / C++ | KataGo 분석(Phase 2) | KataGo 는 외부 엔진이라 프로세스로 호출. 래퍼 언어는 그때 ADR 로 |
| Rust · C# | — | 이 프로젝트에 해당 영역 없음 |

## 11. 구현 초기 검증 관문

조사가 결론을 못 낸 곳이다. **통과해야 "관문부"가 "확정"이 된다.** M1 구현의 맨 앞(단계 0)에서 처리한다.

| ID | 대상 | 통과 기준 | 실패 시 |
|---|---|---|---|
| ~~**G1**~~ | ~~Cloudflare Tunnel~~ — **폐기(Funnel 로 교체, 이력 보존). 대체는 G14** | ~~① WebSocket 이 터널을 통과한다 ② `CF-Connecting-IP` 가 붙어 nginx 에서 읽힌다~~ | — |
| **G2** | Bun WebSocket 장시간 | 목표 연결 수(측정 기준을 시험 전에 고정)에서 장시간 메모리가 증가하지 않고 재접속 복구가 정상, 느린 소비자가 메모리를 무한히 키우지 않음 | Go ws-gateway 로 교체(프로토콜을 언어 중립 스키마로 두어 교체 비용을 낮춘다) |
| **G3** | Next.js on Bun | 빌드·`standalone` 실행·SSR·ISR·정적 에셋·`next-intl`·이미지 최적화가 Bun 런타임에서 정상 | web 만 Node 22 LTS 로 실행 |
| **G4** | DB 드라이버 | Drizzle 호환 + 트랜잭션 + **LISTEN/NOTIFY 전용 연결** + `SKIP LOCKED` 동시성 시험 통과 | 후보 순서대로 대체. **로컬 실측 결과: Bun.sql 통과, 권장(ADR-022 관문 결과)** |
| **G5** | 지표·로깅 | `/metrics` 에 요청 수·지연·outbox 적체 지표가 나오고 레이블 규칙(식별자 금지)을 지킴 | 후보 교체 |
| **G6** | Grafana 임베드 | Public dashboards 가 사이트에 임베드되고 편집·탐색 UI 가 노출되지 않음. **사이트와 다른 출처(Funnel 8443 등)로 노출한 실제 토폴로지에서 재실측 필요**(출처 분리 **사용자 확정 2026-11-06**; 대안(iframe 제거 후 web 직접 차트)은 G6 재실측이 실패할 때의 후퇴 후보) | **후퇴안 없음**(익명 Viewer 는 임의 PromQL 이 열려 부적합, §11.1). 실패 시 임베드를 포기하고 링크/스크린샷으로 대체 |
| **G7** | nginx | ① 사용할 이미지에서 `nginx -V` 로 `realip` 포함 확인 ② 클라이언트가 보낸 주소 헤더가 버려지고 정규화됨 ③ (Oracle 추진 시에만) Oracle 경로 TLS 자동 발급·갱신 방식 확정 — 현재 보류 | 모듈 포함 이미지 사용 또는 직접 빌드, 인증서 발급 컨테이너 분리 |
| **G8** | Envoy Gateway on k3d | HTTPRoute 로 `/api`, `/ws`(WebSocket), `/` 가 라우팅됨 | 다른 구현체 |
| **G9** | Testcontainers on Bun | (선택) Bun 에서 동작 — **S1-6 결정(2026-11-25): CI 시험 DB 는 서비스 컨테이너 `postgres:18` + `TEST_DATABASE_URL` 로 확정, CI 러너에서 Testcontainers 는 미확인·미채택** | compose 서비스 유지 |
| **G10** | Drizzle 마이그레이션 | `generate --custom` raw SQL 이 부분 인덱스·어드바이저리 락 보조 객체를 만들고, 빈 DB 에서 처음부터 적용·재현됨 | 마이그레이션 SQL 직접 관리 |
| **G11** | 별도 주소 정적 호스팅(구 Cloudflare 정적 미러) | ① 무료 한도 안에서 별도 주소의 정적 페이지가 응답, 가입에 카드 불요(ADR-023, design/16) ② **외부 업타임 점검(후보·검증 필요, 서비스 이름 미정)**: 카드 없이 가입되고, 앱 주소의 공개 경로와 대체 페이지를 점검하며, 장애·복구 알림이 Discord 웹훅으로 도착(PC 가 죽으면 같은 PC 의 Grafana 도 죽으므로 이것이 유일한 중단 감지 수단, design/16 §4) | ① 실패 → nginx 폴백만 유지 ② 실패 → 수동 확인 절차만 문서화하고 중단 인지 지연을 수용으로 기록 |
| **G12** | 무료 외부 백업 저장소 | 카드 없이 가입·업로드·복원 가능(ADR-023) | 로컬만, 수동 반출 절차 |
| **G13** | Worker 절체 — **보류: 도메인 확보 후에만 의미**(design/16 §5, 통과 기준은 이력으로 보존) | — | 수동 전환(B안)을 이미 채택 |
| **G14** | Tailscale Funnel (**ADR-051 Accepted 2026-11-14 — [ADR-051](../adr/ADR-051-funnel-g14-measurement-results.md)**; 남은 관찰은 `design/11` S0 잔여 항목) | ① `/ws/public`·`/ws/private` 형 WebSocket 이 Funnel 을 통과한다 — 측정: G1 과 같은 방식으로 에코 서버를 `tailscale funnel` 로 노출하고 wss 연결·메시지 왕복·close 코드 확인 ② 무 ping 유휴 타임아웃과 하트비트 주기 — 측정: 유휴 연결을 끊길 때까지 시각 기록, 서버 `hb` 25초로 유지되는 최대 시간 확인(관찰 상한 명시) ③ 대역폭 한도 체감 — 측정: 동시 연결 수·페이로드를 올리며 처리량·지연 기록(한도 수치는 비공개라 체감만) ④ 클라이언트 IP 확보 여부 — 측정: 에코 서버가 수신 헤더 전체와 소켓 주소를 출력해 실제 IP 를 담은 헤더가 있는지 확인 ⑤ 재시작 후 주소 유지 — 측정: `tailscaled`·호스트 재시작 뒤 같은 `*.ts.net` 주소·Funnel 설정이 유지되는지 ⑥ 인증서 갱신 — 측정: 인증서 만료일 기록, 갱신 후 연결 유지 확인(관찰 기간 명시) ⑦ 종단 성능 — 측정: **한국 클라이언트**(국내 회선)에서 Funnel 경유로 `GET /api/entries` 를 동시 50 으로 3회 측정해 원점 p95(`$upstream_response_time`)와 종단 p50/p95 를 분리 기록. 합격선(**제안값**): 원점 p95 ≤ 300ms(AC-013), 종단 p95 ≤ 800ms, WS 접속 성공률 ≥ 99%, 첫 화면 LCP ≤ 2.5s ⑧ 단일 주소 다중 접속 — 측정: **한 주소에서 50명 동시 접속**(k6 단일 소스)이 nginx 제한에 걸려 429 가 나지 않는지(④ 결과별로 주소별/전역 설정 각각) | ① 실패 → SSE 등 대체(ADR-003 후속) ④ 확보 불가 → 속도 제한을 세션/계정 기준으로만 ③ 한도 부족 → 자산 축소·재검토 |

**쿼리 계층**: 기본 Drizzle 빌더, 표현 불가·측정 정당화 시에만 같은 `tx` 의 `sql` 템플릿(T1), 트랜잭션 밖 전용 연결(T2: LISTEN, 리더 락). 규칙과 raw 레지스트리는 [ADR-025](../adr/ADR-025-query-layer.md).

### 11.1 관문 로컬 실측 요약 (2026-11-04, 개발 PC WSL2·Bun 1.4.4·Docker — 라이브 호스트는 네이티브 Ubuntu 24.04 라 G2·G3·G14 는 호스트에서 재측정, S0-0)

> **증거 규칙 주석(ADR-050, 2026-11-06)**: 아래 수치는 재현 스크립트·원시 결과가 저장소에 없다 → **재현 스크립트 필요(결과만 있음) → 참고값(재현 불가)**. 삭제하지 않고 강등 표기만 한다.

| 관문 | 결과 | 비고 |
|---|---|---|
| G1 (폐기, 이력 — Funnel 에는 적용되지 않음) | **통과(로컬, Cloudflare 임시 터널)** | trycloudflare 임시 터널(cloudflared 2026.10.7)에서 wss 업그레이드·64KB/512KB 에코·서버 close 1001/4408 이 사유까지 그대로 도달, `CF-Connecting-IP`·`X-Forwarded-Proto`·`CF-Ray` 부착. 유휴 ping 이 없으면 약 126초(125.6~126.5초 3회)에 1006 으로 끊기고 서버 hb 25초면 252초(관찰 상한)까지 유지. 에지는 클라이언트의 `X-Forwarded-For`·`True-Client-IP` 를 지우지 않으므로 nginx 정규화(덮어쓰기)가 필수이고, 클라이언트가 보낸 `CF-Connecting-IP` 요청 헤더는 에지가 403(error 1000)으로 거부한다. cloudflared→nginx→Bun 체인에서 `set_real_ip_from 127.0.0.1` + `real_ip_header CF-Connecting-IP` 가 동작. **미확인**: 정식 Named Tunnel·Access 정책·다중 커넥터(HA)·재연결(계정 필요), 임시 터널과 정식 터널의 유휴 한도 차이 |
| G2 | **통과(개발 PC 실측 + 호스트 재측정 PASS — storm·churn·soak82m, 2026-11-11, [`ENV.md`](../../spikes/g2-ws-soak/ENV.md))** — 재현 스크립트·원시 결과: [`spikes/g2-ws-soak`](../../spikes/g2-ws-soak/README.md) (2026-11-10). 1000연결·초당 20건·**82분 소크**: RSS 기울기 −2.6MB/h·종료/워밍업 0.86·GC 후 힙 +0.012MB/h·gap 0·p99 중앙 11ms/최대 32ms, 느린 소비자 10/10 을 앱 큐가 4408 로 격리(끊기까지 약 26분)·주입 후 p99 1.21배. **재접속 폭풍**: SIGTERM 6초·SIGKILL 3.2초 안에 99% 재접속. **접속·해제 59,422회(20분)**: 연결 200 회수·RSS +2MB·GC 후 힙 +0.06MB. 소크는 계획(3시간 30분)보다 짧게 끝냈다(결과 전 결정, 0.5MB/h 이하의 느린 누수는 구분 불가). **Elysia 대 `Bun.serve` 비교(2026-11-11, 34회, [`spikes/g2-elysia-compare`](../../spikes/g2-elysia-compare/ENV.md))**: 사전 고정 판정 Q1(Elysia+앱 큐 사용 가능)=예, Q2(Elysia 라우트·최상위 옵션 또는 네이티브 옵션이 앱 큐를 대체)=아니오. 라우트 옵션은 6/6 무시(격리 0/10), 최상위·네이티브 옵션은 격리하나 `1006` 만, Q2 의 D·E 탈락은 비율 규칙의 정수 ms 한계(‘느리다’ 증거 아님). **B 는 `ws.raw` 우회**(래퍼에 `getBufferedAmount` 없음·이벤트마다 새 래퍼). **미실행**: 수 시간 소크, 래퍼 `send` 비용(ADR-053 로 영향 없음). 호스트 재측정은 2026-11-11 에 끝났다(soak 후반 약 59분은 호스트의 무허가 프로세스(채굴)가 6코어를 점유한 구간과 겹침 — 지연 악화는 관찰되지 않아 합격 유지, 호스트 무결성은 미확인). 아래는 2026-11-04 의 이전 로컬 기록(재현 스크립트 없음, 참고값):  1000연결(public 900 + private 100)·초당 20건·22분 소크: 유실·순서 어긋남 0, RSS 34.3→36.5MB 후 평탄(5분 이후 기울기 +0.45MB/h, 오차 수준). 느린 소비자: **앱 레벨 큐(64건/256KB)가 10/10 을 4408 로 격리**, RSS 평탄. 재접속 폭풍: SIGTERM+bye 는 5초 안에 전량 복구·접속 실패 0, kill -9 는 접속 실패 59~72건 후 1~3초에 복구. `await server.stop()` 은 1000연결에서도 교착(5초 후에도 연결 1000개 잔존) → stop() 을 await 없이 호출하고 bye+close(1001) 후 연결 0 대기(10~14ms). 조건: 앱 레벨 큐 유지, `stop()` await 금지. **미실행**: 수 시간 소크, 부하 20건/초 외 조건 |
| G3 | **통과(조건부) — 노트북·호스트 실측** — 재현 스크립트·원시 결과·환경: [`spikes/g3-next-on-bun`](../../spikes/g3-next-on-bun/README.md) (2026-11-10~11, 최소 앱, next 16.4.5·react 19.3.1·next-intl 4.14.10, Bun 1.4.4) | **호스트(Xeon 1.9GHz, 컨테이너 3코어 제한)**: 기준 1~5·8·9 가 3/3 PASS(빌드 12~13초), Docker 이미지 기준 10 도 3/3(healthy, 이미지 270MB). **노트북(WSL2)**: 1~8 이 3/3 PASS — 빌드·standalone·SSR·로케일 협상·`/healthz`·`/api/time` matcher 제외·요청별 nonce CSP(script 누락 0)·실제 브라우저 하이드레이션·**`style-src-attr 'unsafe-inline'` 만 좁게 여는 안(design/10 §2 후보 (a))이 동작**(빼면 위반 발생)·`next/image`(sharp). **발견:** 요청을 처리한 직후 SIGTERM 을 받으면 종료에 약 6초(`KEEP_ALIVE_TIMEOUT` 5초+1초)가 걸린다 — **Bun 과 Node 22 가 같다**(비호환 아님, `KEEP_ALIVE_TIMEOUT=1000` 이면 2.1초). 종료 코드는 143, 응답은 정상. 컨테이너 종료 유예(`stop_grace_period`)가 6초보다 길어야 하고 기본 10초면 빠듯하다. 노트북은 0.1~13.6초로 요동했고 원인 미확인(WSL2 추정). **기준 9b 재시험(2026-11-12, 개발 PC 로컬)**: 연결 확립 뒤 SIGTERM — 유휴 keep-alive 0.1초, 처리 중 요청 있는 연결 6.6~6.7초(둘 다 143, 10초 안, 3/3 PASS; 종료 유예는 이 값보다 길게). **호스트 재측정 추가(2026-11-12, `spikes/host-remeasure` 의 컨테이너 실행기, 6코어 제한 없음, [`ENV.md`](../../spikes/g3-next-on-bun/ENV.md))**: 브라우저 기준 6(하이드레이션·CSP 위반 0)·7(`style-src-attr` 열면 0건·빼면 1건) 3/3 PASS, 9b 기준 12(유휴 keep-alive 0.1초·143)·13(처리 중 요청 6.8초·200 완결·143, 10초 안) 3/3 PASS. 호스트 값이라 개발 PC 와 교차 비교하지 않는다. 호스트의 무결성은 미확인(G2 소크 후반 무허가 프로세스, 이번 측정은 그 이후). **미실행:** 실제 앱 규모(번들·R3F·shadcn), Node 22 와의 성능 비교(응답·메모리), `bunx shadcn` 호환. 아래는 2026-11-04 이전 기록(재현 스크립트 없음, 참고값): Next 16.4.5·React 19.3.1 이 Bun 1.4.4 에서 빌드(Turbopack 기본, 약 5.9초)·standalone(41MB)·SSR·ISR·재검증·Server Action·next-intl·next/image(sharp)·우아한 종료(종료 코드 143)·Docker(`oven/bun:1.4` 멀티스테이지, 최종 341MB, 헬스체크 `bun -e fetch`)·dev HMR 정상. Node 25 대비(단일 측정, 참고치) 부하 후 RSS 186 vs 413MB, `/ko` 평균 8.3 vs 15.9ms. Bun 은 의존성 postinstall 을 기본 차단하나 sharp 는 optionalDependency 라 동작. **조건**: nonce CSP 는 정적·ISR 페이지에서 하이드레이션을 깨뜨림 → 모든 페이지 동적 렌더로 확정(10 §2). **미실행**: Node 22 LTS 직접 비교(호스트에 Node 25 만 있음), `bunx shadcn` CLI 호환 |
| G6 | **통과(로컬)** | Public dashboards 가 다른 오리진 iframe 에서 렌더(패널 결과 표시, 콘솔 오류 없음). 필요: `GF_SECURITY_ALLOW_EMBEDDING=true`(기본은 `X-Frame-Options: deny`), 익명 접근은 off 유지, iframe `sandbox="allow-scripts allow-same-origin"`(둘 다 필수), 사이트 CSP `frame-src` 에 Grafana 공개 출처 1개. 공개 URL 에서 `/explore`·다른 대시보드·`/api/search`·`/api/datasources`·`/api/ds/query` 는 막히고 쿼리 API 는 저장된 패널 쿼리만 실행(임의 `expr` 무시). 주의: 공개 페이지 HTML 에 데이터 소스 이름·uid·내부 URL 이 노출, Grafana 포트 `/metrics` 무인증(프록시 차단 대상), 공개 토큰이 곧 자격(유출 시 해제·재발급). **익명 Viewer 안은 `POST /api/ds/query` 로 임의 PromQL 이 실행(`count({__name__=~".+"})` 200)되고 다른 대시보드·데이터 소스 목록이 열려 후퇴안으로도 부적합** |
| G8 | **통과(로컬, k3d v5.9.0)** | Gateway Programmed=True, `/api`·`/ws` 경로(WS 업그레이드·왕복)·`/` 라우팅. Gateway API v1.7.0 + Envoy Gateway v1.9.3 를 그대로 helm 설치하면 CRD(차트 내장 v1.6.1) 충돌 → `kubectl apply --server-side` 로 v1.7.0 표준 채널, EG 차트는 `--set crds.enabled=false` + 차트 `crds/generated` 의 EG CRD 별도 적용. 유휴 타임아웃 기본값은 사실상 무제한(504초 유지), 조정은 `ClientTrafficPolicy`/`BackendTrafficPolicy` 의 `spec.timeout.http.streamIdleTimeout`(`requestTimeout`·`connectionIdleTimeout` 은 WS 에 효과 없음). 롤링 중 WS: `preStop sleep 5` + readyz 503 + bye/1001 → 새 연결 실패 0/1156, 연결 40개 모두 1001 로 종료·첫 시도 재접속 성공; preStop 없이 우아한 종료만이면 새 연결 실패 26/837. 주소 헤더 정규화는 `ClientTrafficPolicy` `headers.earlyRequestHeaders`(remove `x-forwarded-for`·`cf-connecting-ip`, set `x-real-ip=%DOWNSTREAM_REMOTE_ADDRESS_WITHOUT_PORT%`; `x-real-ip` 를 remove 와 set 에 동시에 두면 사라짐). 운영 경로는 catch-all 에 걸려 노출되므로 `HTTPRouteFilter` `directResponse` 404 + 정확 일치 HTTPRoute. 리소스: EG 컨트롤 플레인 40~84Mi, 프록시 17~54Mi. **미확인**: 호스트 실 클라이언트 IP(k3d serverlb 가 L4), WS 업그레이드 요청에서의 헤더 정규화, `sectionName` 단위 정책 |
| G9 | **통과(로컬)** | testcontainers 12.2.1 + postgres:18.6 이 bun test 에서 동작(시작 약 2~5초, 정지 0.25초). Ryuk 필수(켜면 SIGKILL 후 약 11초 안에 정리, 끄면 12초 뒤에도 누수). `bun test --parallel` 에서는 preload 가 워커마다 컨테이너를 만들므로 **래퍼가 컨테이너 1개를 띄우고 `DATABASE_URL` env 로 공유**(총 4.0초). `beforeAll` 기본 5초는 부족 → 60초. compose Postgres 대안은 템플릿 DB 복제(`CREATE DATABASE … TEMPLATE`, WAL_LOG 중앙값 약 36ms, 병렬 8개 191ms, 복제본 10개 삭제 4.2초). **S1-6 결정(2026-11-25)**: CI 시험 DB 는 서비스 컨테이너 `postgres:18` + `TEST_DATABASE_URL` 로 확정했고, 위 통과는 로컬 결과일 뿐 CI 러너에서 Testcontainers 는 확인하지 않았다 |
| 도구 | **확인(로컬)** | gitleaks 8.30.1: 저장소 이력 9커밋 누출 0, 기본 규칙에 Discord 웹훅이 없어 `.gitleaks.toml` 사용자 규칙 필요(추가 후 합성 비밀 3건 모두 검출), CI 는 `git` 모드·pre-commit 은 `gitleaks git --staged`(작업 트리 `dir` 모드는 `~/.claude/skills/*/references/secrets.md` 예제 오탐). **CI 채택(S1-15, 2026-11-26)**: 릴리스 CLI 바이너리 8.30.1 + sha256 검증 — `gitleaks/gitleaks-action` v2+ 는 조직 소유 저장소에 `GITLEAKS_LICENSE` 를 요구하고 MIT 가 아니라 쓰지 않는다(Q8). 이 호스트에는 바이너리가 없어 검출 시험은 CI 첫 실행이 확인한다. age 1.3.2: `-r` 공개키만으로 암호화, 개인키 없이 복호화 불가(`identities are required`), 50MB 0.10초. Playwright 1.64.1: `bun add -d @playwright/test` + `bunx playwright install chromium`(약 150MB)으로 Bun 에서 동작 → **E2E 도구로 채택** |
| G5 | **통과(개발 PC 실측 + 호스트 재측정 PASS, 2026-11-11, [`ENV.md`](../../spikes/g5-metrics/ENV.md))** — 재현 스크립트·원시 결과·환경: [`spikes/g5-metrics`](../../spikes/g5-metrics/README.md) (2026-11-10, 커밋 `3148837`) | Bun 1.4.4·elysia 1.4.30·prom-client 15.1.3. 기준 1~9·11·12 가 3회 반복 모두 PASS: `/metrics` 형식 파싱 실패 0, `pf_http_requests_total` 정확(`/api/entries/:id` 5회 → 한 시리즈), 설계 버킷 12개, outbox 적체 지표가 큐 상태(7→3, age 42)를 따라감, `LabelPolicy`(금지 레이블 정의 예외·prod 에서 버림+`pf_metrics_dropped_total`), 카디널리티(UUID 경로 1,000건+404 경로 1,000건 뒤에도 시리즈 20, UUID·IPv4 0건), 스크레이프 p95 ≤ 50ms(시리즈 약 100개). **첫 실행에서 결함 발견**: 기준 1~9 는 통과했으나 stderr 에 `NaN` 예외가 3,000건 이상 — 요청 시작 시각을 `derive` 에 두면 Elysia 가 404 에서 `derive` 를 실행하지 않아 404 지연이 히스토그램에 기록되지 않았다. `onRequest`+`WeakMap` 으로 고치고 기준 12 를 ‘발견 후 추가’ 로 넣었다(design/17 §3 반영). **미실행**: 구조화 로깅(S7), 앱 여러 개의 `app` 레이블. 관찰(판정 아님): `nodejs_eventloop_lag_seconds` 가 0 이 아닌 값으로 나왔고 p99·RSS 는 유효, GC 지속시간 샘플은 0건. 이전 기록(2026-11-04, 재현 스크립트 없음, 참고값): prom-client 15.1.3 이 Bun 1.4.4 에서 Registry·Counter·Histogram·`/metrics` 동작, `nodejs_eventloop_lag_seconds` 는 항상 0 |
| G4 | **통과(개발 PC 실측 + 호스트 재측정 PASS, 2026-11-11, [`ENV.md`](../../spikes/g4-g10-db/ENV.md))**, Bun.sql 권장 — 재현 스크립트·원시 결과·환경: [`spikes/g4-g10-db`](../../spikes/g4-g10-db/README.md) (2026-11-10, 커밋 `9a3ca98`) | postgres:18 에서 기준 8개가 3회(반복마다 새 컨테이너) 모두 PASS: Drizzle `bun-sql` 빌더·트랜잭션 커밋/롤백, `Bun.SQL` 전용 연결의 LISTEN 이 NOTIFY 100개를 순서대로 100/100, **컨테이너 재시작 뒤 30초 이내 자동 재구독**, `FOR UPDATE SKIP LOCKED` 1000행×8워커 중복 0·누락 0, 임대 만료 뒤 이전 소유자의 늦은 완료 0행, `pg_try_advisory_lock` 리더 정확히 1개·종료 뒤 2초 안에 승계, 유니크 위반 `errno` 23505. **미실행**: pgbouncer 등 중간 계층, 부하 성능. 이전 기록(2026-11-04, 재현 스크립트 없음, 참고값): Drizzle 0.45.4 의 bun-sql·postgres-js·node-postgres 어댑터 모두 동작. 어떤 드라이버든 끊긴 동안의 NOTIFY 는 유실되므로 재구독 후 `change_log` 를 마지막 seq 부터 다시 읽는 보정은 유지 |
| G7 ①② | **통과(개발 PC 실측 + 호스트 재측정 PASS, 2026-11-11, [`ENV.md`](../../spikes/g7-nginx-realip/ENV.md))** — 재현 스크립트·원시 결과·환경: [`spikes/g7-nginx-realip`](../../spikes/g7-nginx-realip/README.md) (2026-11-10, 커밋 `d1cf0a8`) | Funnel 기준(`X-Forwarded-For` 만 신뢰, ADR-051 결정 3)으로 기준 10개가 PASS, `nginx:stable` 3회 반복 결과 동일. `nginx:stable`·`stable-alpine`(1.30.6)·`mainline`(1.31.8) 모두 realip 포함. 신뢰 대역 안의 홉이 보낸 XFF 가 `X-Client-IP` 로 정규화, 위조 `X-Real-IP`·`X-Client-IP`·`CF-Connecting-IP` 는 업스트림에 도달하지 않음, 다중값 XFF 는 마지막 값만 채택, 신뢰 대역 밖 소스의 위조 XFF 는 무시, IPv6 주소 정규화, `limit_req` 가 정규화된 주소를 키로 씀, WebSocket 업그레이드 통과(101+에코), 8KB XFF·잘못된 주소 문자열에도 nginx 생존. **미실행**: 실제 Funnel 경유 요청(헤더를 흉내 낸 요청으로만 검증 — Funnel 헤더는 ADR-051 에서 실측), 호스트의 Docker 네트워크 대역(compose 에서 고정, S1·S8), IPv6 클라이언트의 실제 경로. 이전 기록(2026-11-04, 재현 스크립트 없음, 참고값): 공식 nginx 이미지(stable·alpine·mainline) 모두 realip 포함. 신뢰 대역 밖 `CF-Connecting-IP` 는 무시되고 위조 `X-Forwarded-For` 등은 정규화. 신뢰 대역은 Cloudflare 전제였으므로 폐기, Funnel 용 신뢰 대역·헤더는 G14 ④ 에서 확인 필요 |
| G11·G12 | **미확인(계정 필요)** | 정적 호스트·외부 저장소 가입이 필요해 로컬에서 확인할 수 없다. (G13 은 보류, G14 는 Tailscale 계정·실제 Funnel 이 필요해 로컬에서 확인할 수 없다.) 구현 단계에서 사용자가 계정을 만든 뒤 확인 |
| G7 ③ | 미확인 | 이미지에 `ngx_http_acme_module.so` 가 있으나 동작 시험은 안 함 |
| G10 | **통과(개발 PC 실측 + 호스트 재측정 PASS, 2026-11-11, [`ENV.md`](../../spikes/g4-g10-db/ENV.md))** — 재현 스크립트·원시 결과·환경: [`spikes/g4-g10-db`](../../spikes/g4-g10-db/README.md) (2026-11-10, 커밋 `244afdc`) | drizzle-orm 0.45.4·drizzle-kit 0.31.11·pg 8.23.1, postgres:18. 기준 1~10 이 3회 모두 PASS: 런타임 마이그레이터(`drizzle-orm/bun-sql/migrator`)와 `drizzle-kit migrate`(CLI, `pg` 드라이버) 둘 다 두 마이그레이션 적용, 부분 UNIQUE(활성 중복 23505·소프트 삭제 뒤 허용)·부분 인덱스·CHECK(23514)·`try_leader`·NOTIFY 트리거 동작, 새 DB 두 개의 `pg_dump --schema-only` 가 **바이트 동일**, 재실행은 이력·스키마 불변, CLI 덤프 = 런타임 마이그레이터 덤프. **발견**: `drizzle-kit migrate` 는 Bun 내장 드라이버(`Bun.sql`)를 못 써서 `pg` 를 따로 요구한다(그래서 기준 1 을 결과 전에 런타임 마이그레이터로 정정). 적용된 마이그레이션 파일을 고쳐도 오류·변경 없이 조용히 무시됨(관찰 8) → 규칙 ③. 아래 운영 규칙 |
| G10b | **통과(개발 PC 실측 + 호스트 재측정 PASS, 합성 스키마, 2026-11-11)** — 모듈별 마이그레이션 폴더·이력 표(`pf_migrations.<모듈>`)가 순서와 무관하게 같은 스키마를 만들고, 한 모듈 재적용·단독 적용이 다른 모듈에 영향이 없음. 공유 기본 이력 표는 역순 적용에서 오류 없이 모듈을 건너뛰어 쓸 수 없음. 증거: [`spikes/g10b-module-migrations`](../../spikes/g10b-module-migrations/ENV.md) (2026-11-11, 커밋 `5ddc47d`) — ADR-052 결정 7 |
| G11 | **부분 통과(합성 모듈, 개발 PC + 호스트 재측정에서도 기준 4 FAIL 재현, 2026-11-11)** — 임포트 위반 5종 검출·격리 빌드·버전 게이트·인프로세스=별도 프로세스·토큰 6종 3회 통과. **사전 고정 기준 4 FAIL**(타입 전용 의존은 번들이 못 봄) → 추출 게이트는 격리 타입체크 필수. 실제 guestbook·`InTx` 쌍 미검증. 증거: [`spikes/g11-module-extraction`](../../spikes/g11-module-extraction/ENV.md) — ADR-052 결정 5 |

**Drizzle 마이그레이션 운영 규칙(G10 실측)**: ① `drizzle-kit push` 금지 — 스키마 정의에 없는 raw 부분 인덱스·CHECK 를 지우려 한다. `generate` + `migrate` 만 쓴다. ② 대기 중 마이그레이션은 한 트랜잭션이라 `CREATE INDEX CONCURRENTLY` 불가(필요하면 별도 절차). ③ 이미 적용된 파일을 고치면 해시 검사가 없어 조용히 무시된다 → 적용된 파일은 수정 금지(CI `migration immutable` 이 확인, design/09). ④ 이력의 마지막 `when` 보다 과거인 새 마이그레이션은 조용히 건너뛴다 → 브랜치 병합 시 저널 순서 확인(같은 잡이 `_journal.json` 의 `when` 순서를 확인). ⑤ `schemaFilter` 는 스키마 이름을 나열한다(`*` 불가). ⑥ raw 객체(부분 인덱스·함수·트리거) 목록은 스냅샷에 없으므로 따로 관리한다. ⑦ 마이그레이션 안전장치(2026-11-05 검토): 적용 직전 `pg_dump | age` 백업, CI `migration n-1`(새 스키마에서 직전 이미지 시험)·`migration lint`(위험 DDL 정적 검사, 도구 후보 `squawk` — 미검증), 마이그레이션 포함 릴리스는 `stable` 수동 승격(design/09 §2·§5·§6).

## 12. 버전 고정 정책

- **잠금 파일(`bun.lock`)을 커밋**하고 CI 는 잠금 기준으로 설치한다.
- Drizzle 은 **0.45.x 로 고정**한다. 1.0 안정판이 나오면 업그레이드 ADR 을 쓴다(마이그레이션 이력 변환 포함).
- 컨테이너 이미지는 **메이저(+마이너) 태그 고정**(`postgres:18`, `oven/bun:1.4` 등)하고 갱신 주기를 정한다.
- 이 문서의 버전은 조사 시점 값이다. **구현 시작 시 한 번 재조회**해서 갱신한다.
- 보안 패치는 정기 점검 항목이다(공급망 점검은 `supply-chain-audit` 스킬 기준).

## 13. 미결

| 항목 | 결정 시점 |
|---|---|
| 로깅·지표 라이브러리 | G5 |
| ~~DB 드라이버~~ | G4 로컬 실측으로 Bun.sql 선택(실서버 재시험은 S0-4) |
| Oracle 경로 TLS 자동화 방식 | Oracle 추진 시(현재 미추진) |
| Redis 라이선스 조건 확인(Redis 확정, U8), 클라이언트 | Phase 3 착수 시(ADR-031) |
| ~~E2E 도구~~ | Playwright 1.64.1 채택(Bun 동작 확인, §11.1) |
| 3D·게임 관련 라이브러리 | Phase 1 |
| 백업 실행 도구(cron/컨테이너) | M1 후반(systemd 타이머, ADR-027). 암호화는 age 1.3.2 확인(§11.1) |
| G11 별도 주소 정적 호스팅, G12 무료 외부 백업 저장소, G14 Tailscale Funnel (G13 Worker 절체는 보류) | 계정 필요, 구현 단계 |
| 수 시간 소크, Node 22 LTS 직접 비교 (정식 Named Tunnel·Access·다중 커넥터는 Cloudflare 폐기로 해당 없음) | S0 실서버 재시험 |
