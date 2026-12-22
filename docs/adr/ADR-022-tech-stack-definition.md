# ADR-022: 전체 기술 스택 확정과 구현 초기 검증 관문
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 S1·S2와 최소 공개 사이트가 이 스택으로 돌아간다(Bun 1.4.4, TypeScript 7.0.2, Elysia 1.4.30, Drizzle 0.45.4 + Bun.sql, Bun으로 실행하는 Next 16.4.5, nginx 1.30-alpine, Tailscale Funnel). 관문은 G2·G3(조건부)·G4·G5·G7 ①②·G10이 개발 PC와 호스트에서 통과했고, G6·G8·G9는 로컬에서만 통과했으며, G11·G12는 확인 전, G13은 보류, G14는 ADR-051에서 정리했다.
- 근거: 사용자 지시("명세 확정 전에 전체 기술 스택을 정의") / 인터뷰 R11 / 웹 조사 2건(2026-11-04, 공식 문서·릴리스 기준) / 정본 표는 [tech-stack.md](../domains/tech-stack.md)

## 맥락
ADR-004는 핵심 스택(Bun, Elysia, Next.js, WebSocket, 공유 타입)만 정했고 ORM, 프록시, 린트, 테스트, OAuth, CI 같은 것은 "구현 시 선정(미결)"으로 남겼다. 미결이 여기저기 흩어져 있으면 구현 첫날 결정이 한꺼번에 몰리고 서로 어긋난다. 그래서 명세를 확정하기 전에 **스택 전체를 한 표로 닫고**, 공식 근거가 모자란 곳은 **관문으로 따로 적기로** 했다. 또 이 엔진의 언어별 역할 표(WebSocket·고성능은 Go 등)와 이 프로젝트의 선택이 일부 다르기 때문에, 어디가 의도한 이탈인지도 남겨야 했다.

## 결정
스택 전체의 정본은 [tech-stack.md](../domains/tech-stack.md)다. 이 ADR에는 **결정한 이유, 추천과 달라진 곳, 관문**만 적는다.

### 확정된 핵심
| 영역 | 결정 | 2026-12-22 현재 |
|---|---|---|
| 런타임 | Bun(web을 포함한 모든 컨테이너), TypeScript 엄격 모드 | Bun 1.4.4(`packageManager`, 이미지 `oven/bun:1.4.4`), TypeScript 7.0.2. web도 Bun으로 실행한다(`infra/docker/Dockerfile.web`) |
| 백엔드 | ElysiaJS 1.4.x, TypeBox 검증, **GitHub OAuth 직접 구현** | `apps/api`가 Elysia 1.4.30을 쓴다. 스키마는 `@sinclair/typebox` 0.34.52(`packages/protocol`). GitHub OAuth(PKCE + state)는 S2-3에서 직접 구현했다 |
| 데이터 | PostgreSQL 18, **Drizzle 0.45.x 고정**(1.0 rc는 안정화 뒤), 마이그레이션은 forward-only | drizzle-orm 0.45.4 + Bun.sql, 모듈별 마이그레이션 실행기는 `packages/db`. 운영 DB는 `postgres:18-alpine`(digest 고정) |
| 프론트 | Next.js 16 App Router, React 19, Tailwind 4, shadcn/ui, TanStack Query, next-intl, 브라우저 내장 WebSocket + 직접 구현한 재접속 | Next 16.4.5·React 19.3.1로 만든 최소판만 있다. Tailwind, shadcn/ui, TanStack Query, next-intl은 아직 넣지 않았다(DV-072, TD-17 17-4). WebSocket 클라이언트는 S4 이후 |
| 진입 | **nginx**, Tailscale Funnel(집 PC, 2026-11-05에 Cloudflare Tunnel에서 바꿨다), Gateway API + Envoy Gateway(k3d 검증) | nginx `1.30-alpine`(digest 고정)과 Funnel(`https://qd.tail91f132.ts.net`)로 공개 중이다. k3d와 Gateway API는 S8 |
| 관측 | Prometheus, Grafana(**Public dashboards 우선**), k6 | 구조화 로그와 `/healthz`·`/readyz`만 있다(`modules/observability`). 지표와 대시보드는 S7, k6 부하 시험은 S9(S9-2·S9-6) |
| 도구 | Bun 워크스페이스 단독, **dependency-cruiser**(계층·패키지 경계)와 `check-cqrs`(CQRS 경계), **Biome**, `bun test` | dependency-cruiser 18.7.2(swc 파서), Biome 2.6.8. `bun run arch`가 dependency-cruiser, `check-cqrs`, `check-purity`를 한 번에 돌린다 |
| CI | GitHub Actions, amd64·arm64 네이티브 러너 → GHCR | GHCR로 올리는 것은 그대로지만 지금은 amd64 하나만 빌드한다(DV-069). 서버가 amd64가 아니게 되면 다시 연다 |
| M1에서 쓰지 않는 것 | Go, Rust, Python, C#, C++, Redis/Valkey, Turborepo | 그대로다 |

### 추천과 다르게 정한 것 (사용자 선택)
| 항목 | 추천 | 사용자 선택 | 감수하는 위험 | 완화 |
|---|---|---|---|---|
| web 실행 런타임 | Node 22 LTS로 실행(빌드·패키지는 Bun) | **Bun으로 실행** | Next 공식 요구는 Node ≥ 20.9이고, Bun으로 실행하는 경우에 대해서는 Next 쪽 보증도 한계 기록도 없다. 장애가 나면 원인을 가르기 어렵다 | **관문 G3**(빌드, SSR, ISR, `next-intl`, 이미지 최적화 검증). 실패하면 web만 Node 22 LTS로 바꾼다. 컨테이너 이미지가 나뉘어 있어 바꿀 범위는 web 하나다 |
| 리버스 프록시 | Caddy | **nginx** | `realip` 모듈이 소스 기본 빌드에 없어 이미지를 확인해야 한다. Oracle 경로(선택적 후속, 추진하지 않음)의 TLS 자동화는 따로 구성해야 한다(ACME 모듈이나 발급 컨테이너) | **관문 G7**(`nginx -V`, 헤더 정규화, TLS 방식 확정). 속도 제한은 `limit_req`가 내장이라 Caddy보다 낫다 |

두 선택 모두 관문 결과를 보고 그대로 두었다. G3는 조건부로 통과해 web은 Bun으로 실행하고 있고, G7은 ①②가 통과해 공식 이미지를 그대로 쓴다. G7 ③(TLS 자동화)은 Oracle을 추진할 때까지 보류다.

### 조사 결과로 바뀐 이전 결정
| 이전 | 변경 | 이유 |
|---|---|---|
| ADR-007: Grafana 익명 읽기 전용 뷰 + iframe 임베드 | **Public dashboards 우선**. 임베드는 G6 로컬 실측에서 통과했다(`GF_SECURITY_ALLOW_EMBEDDING=true`). **후퇴안은 없다**(익명 Viewer는 임의 PromQL이 열려 맞지 않다). 안 되면 링크나 스크린샷으로 대신한다 | Grafana 공식 문서가 익명 접근보다 Public dashboards를 더 안전한 공유 방법으로 안내한다 |
| ADR-004: OAuth 라이브러리 미정 | 직접 구현 | Arctic은 2026-07에 deprecated됐고, Better Auth는 토큰을 해시로 저장하는지 문서에 없어 `identity.session` 설계와 부딪힐 수 있다 |
| ADR-004: ORM 후보 | Drizzle 0.45.x 고정 | 엔진 규약상 DB 정본은 Drizzle이다. 1.0은 아직 rc이고 마이그레이션 폴더 구조가 바뀐다 |
| ADR-001: 경계 검사 도구 미정 | dependency-cruiser | 계층·패키지 규칙은 이 도구의 경로 규칙으로 표현할 수 있다. CQRS 규칙은 경로만으로는 표현되지 않아 스키마 객체 기준인 `scripts/check-cqrs.ts`가 맡는다(design/01 §5). Biome은 임포트하는 쪽을 구분하지 못해 맞지 않는다 |

## 설계 상세

### 엔진 언어 표와의 관계
이 엔진의 언어별 역할 표는 여러 프로젝트에 공통으로 쓰는 기본값이다. 예전에는 로컬 에이전트 가이드에 들어 있었지만 스택 판정은 프로젝트의 사실이라 떼어 냈고, 이 프로젝트의 정본은 [tech-stack.md](../domains/tech-stack.md)다. 가이드 파일은 사용자 결정으로 공개 저장소에 두지 않는다(2026-11-06).

이 프로젝트는 **M1을 TypeScript 하나로 간다.** 표와 다른 곳은 ws-gateway 하나다. 표는 Go인데 여기는 Bun이고, **의도한 이탈**이다. 소켓 계층은 Elysia가 아니라 `Bun.serve`로 쓰기로 했다(ADR-053).
- 근거: 서버와 클라이언트가 프로토콜 타입을 공유한다(ADR-004). 컨테이너 이미지 하나로 엔트리포인트 셋을 띄운다. 무료 자원에서 돌릴 만큼 가볍다.
- 위험: 다수 연결을 오래 유지할 때 Bun이 안정적이라는 공식 근거가 없었다. 이것을 **관문 G2**로 확인했다(아래 실측 결과).
- 교체 가능성: 프로토콜 메시지 스키마를 TypeBox 정의에 가두지 않고 **언어 중립 스키마(JSON Schema로 내보낼 수 있는 형태)**로 둔다. G2가 실패해 Go로 바꾸더라도 클라이언트와 프로토콜은 그대로 두기 위해서다. 지금은 `bun run gen:schema`가 `packages/protocol`의 스키마를 `packages/protocol/schema/*.json`으로 내보낸다.

### ws-gateway 언어 비교 측정 (2026-11-04): Bun 유지
> **증거 규칙 주석(ADR-050, 2026-11-06)**: 아래 수치는 재현 스크립트와 원시 결과가 저장소에 없다. 그래서 **재현 스크립트 필요(결과만 있음), 참고값(재현 불가)**으로 낮춰 표기한다. 지우지는 않는다.

Go(coder/websocket), C#(.NET 10 Kestrel 순수 WebSocket), Bun(Elysia)으로 같은 코어를 만들어 비교했다. WSL2 loopback, 서버 2코어, 부하 생성기 4코어, 3회 반복 중앙값이라 **상대 비교로만 읽어야 한다**.
| 항목 | Go | C# | Bun |
|---|---|---|---|
| 유휴 RSS 10k 연결 | 299MB | 229MB | 89MB |
| 연결당 증가분(10k) | 약 30KB(기본 버퍼, 튜닝 여지 있음) | 약 17KB | 약 5.5KB |
| 팬아웃 1k·초당 10건 p50/p99 | 3.3/21.9ms | 3.7/9.2ms | 2.8/11.1ms |
| 팬아웃 1k·초당 100건 p50/p99 | 2.5/11.4ms | 2.8/8.8ms | 2.45/13.9ms |
| 5k·초당 10건 p50/p99 | 18.2/76ms | 18.4/63ms | **11.0/29.4ms** |
| 유실·중복 | 0 | 0 | 0 |
| 느린 소비자(100연결 중 10개 미독·초당 2000건) | 10/10 서버가 끊음(15MB) | 10/10 서버가 끊음(90MB) | **설정 위치에 따라 다르다. 아래 참고** |
- 목표 규모(동시 50, 최대 수천)에서는 세 언어 모두 충분하다. 성능은 언어를 바꿀 이유가 되지 않았다.
- **정정(2026-11-04, 재측정)**: 처음 표의 Bun 지연(1k·초당 100건 1.8/4.6ms 등)은 Bun 서버가 `performance.timeOrigin + performance.now()`로 찍은 타임스탬프가 벽시계와 어긋나서 나온 값이었다. 이 WSL2 호스트에서 분당 수 초씩 어긋나는 것을 G2 소크에서 확인했다. `Date.now()`로 고쳐 같은 호스트 상태에서 세 언어를 다시 잰 값이 위 표다. 결론은 약해졌다. **Bun은 Go, C#과 "비슷하다"**. 1k 구간에서는 사실상 동률이고, `Date.now()`가 ms 해상도라 지연이 낮은 구간은 상대 오차가 크다. **5k 연결 구간에서만 p50이 약 40% 낮고 p99도 낮다.** 메모리와 느린 소비자 결과는 타임스탬프와 상관이 없어 그대로다. 측정하는 동안 호스트에 다른 부하(dotnet, Grafana 등)가 있었고 Go와 C#은 1회씩만 쟀으므로 순위는 범위로 읽는다.
- **Bun의 느린 소비자 보호는 설정을 어디에 두느냐에 따라 동작이 갈린다**(시나리오 4b, 각 3회).
  - `.ws()` 라우트 옵션의 `backpressureLimit`/`closeOnBackpressureLimit`: **적용되지 않는다**(0/10 종료, RSS 110~120MB).
  - `new Elysia({ websocket })` 최상위 옵션: 10/10 끊지만 **정상 연결 p99가 531~886ms로 나빠졌다**(원인 모름, 3회 재현).
  - 순수 `Bun.serve`: 10/10 끊고, p99 0.5~0.7ms, RSS 33MB.
  - 그래서 기본값에 기대지 않기로 했다. **G2에서 이 동작을 직접 시험하고**, Elysia를 거치는 쪽이 지연을 해치면 ws-gateway의 WebSocket 부분만 `Bun.serve`로 쓰거나 송신 큐 상한을 앱 코드에 직접 두기로 했다. 이 갈림길은 G2(2026-11-10~11)와 ADR-053에서 닫혔다. 소켓 계층은 `Bun.serve`로 쓰고, 느린 소비자는 앱 코드의 송신 큐 상한으로 끊는다.
- 한계: 단일 머신 loopback이다(TLS·프록시 없음). 팬아웃 지연은 반복마다 편차가 커서 순위가 아니라 범위로 읽는다. 부하 생성기가 약 1코어를 써서 지연 차이에 생성기 영향이 섞여 있다.
- 단시간 측정이라 며칠 단위 안정성은 여기서 답하지 못한다. 그건 G2의 몫이다.
- C#은 SignalR이 프로토콜을 고정해 맞지 않고(순수 WebSocket만 쓸 수 있다), Prometheus 라이브러리가 약하며, 스키마에서 판별 유니온을 만드는 생성기가 있는지 확인하지 못했다. 그래서 교체 후보로는 Go보다 못하다. **G2가 실패하면 교체 대상은 Go다.**

### 구현 초기 관문 (tech-stack.md §11)
조사로 결론을 내지 못한 것들이다. 처음에는 G1~G10 열 가지였고, G11·G12는 ADR-023에서, G13은 design/16에서, G14는 Funnel로 바꿀 때 더했다. M1 구현의 **단계 0(S0)**에서 처리하고 결과는 이 ADR에 더한다. 재현 스크립트와 원시 결과는 `spikes/`에 있다.
| 관문 | 내용 | 2026-12-22 상태 |
|---|---|---|
| G1 | ~~Cloudflare Tunnel의 WebSocket 통과와 `CF-Connecting-IP` 부착~~ | **폐기**(Funnel로 바꿨다, 이력만 남긴다). G14가 대신한다 |
| G2 | Bun WebSocket 장시간·다수 연결 안정성 | 통과(개발 PC 2026-11-10, 호스트 2026-11-11). 수 시간 소크는 82분으로 갈음했다 |
| G3 | Next.js를 Bun으로 실행 | 조건부 통과(호스트 기준 1~13). 운영 서버의 수치 재측정은 대기 중이다(런북 U8) |
| G4 | DB 드라이버(LISTEN/NOTIFY 전용 연결, SKIP LOCKED) | 통과(개발 PC·호스트). Bun.sql로 정했다 |
| G5 | 지표·로깅 라이브러리의 Bun 호환 | 통과(개발 PC·호스트, prom-client 15.1.3, Elysia 훅 기준). `Bun.serve`용 계측은 확인하지 않았다(ADR-053) |
| G6 | Grafana Public dashboards iframe 임베드 | 로컬 통과. 출처를 나눈 실제 구성에서 다시 재는 것은 S7-3 |
| G7 | nginx `realip`, 헤더 정규화, TLS 자동화 | ①② 통과(개발 PC·호스트). Funnel 실경유는 2026-12-19 운영 확인 L4-6에서 통과했고 IPv6 경로는 확인하지 못했다. ③은 Oracle을 추진할 때까지 보류 |
| G8 | Envoy Gateway의 k3d WebSocket 라우팅 | 로컬 통과. S8-5에서 다시 본다 |
| G9 | Testcontainers on Bun(선택) | 로컬 통과. CI 시험 DB는 서비스 컨테이너 `postgres:18`로 정해 채택하지 않았다(S1-6) |
| G10 | Drizzle raw SQL 마이그레이션 재현 | 통과(개발 PC·호스트) |
| G11·G12 | 별도 주소 정적 호스팅(구 Cloudflare 정적 미러), 무료 외부 백업 저장소(ADR-023에서 추가) | 확인 전(계정이 필요하다). S8-3, S8-4 |
| G13 | Worker 절체(design/16) | **보류**. 도메인을 확보한 뒤에만 의미가 있다 |
| **G14** | **Tailscale Funnel**: WebSocket 통과, 유휴 타임아웃과 하트비트 주기, 대역폭 체감, 클라이언트 IP 확보, 재시작 후 주소 유지, 인증서 갱신 | **[ADR-051](ADR-051-funnel-g14-measurement-results.md) Accepted(2026-11-14)**. 인증서 갱신, 대역폭 변동 원인, 출발지별/전체 상한 관찰은 `design/11` S0 잔여 항목에 있다 |

ADR-052의 모듈별 마이그레이션 시험(G10b)과 모듈 추출 스파이크(`spikes/g11-module-extraction`)도 S0에서 돌렸다. 결과는 tech-stack §11.1과 ADR-052에 있다. 추출 스파이크의 이름이 위 표의 G11과 겹치니 읽을 때 주의한다.

관문 중 **설계를 바꿀 만한 크기는 G1(지금은 G14)과 G2**였다. G1이 실패하면 실시간 방식이, G2가 실패하면 ws-gateway 언어가 바뀐다. 둘 다 결론이 났다. G14 ①이 통과해 WebSocket을 그대로 쓰고(ADR-051 결정 1), G2도 통과해 ws-gateway는 Bun에 남았다(ADR-053). 나머지 관문은 실패해도 도구를 바꾸는 정도로 흡수된다.

### 관문 실측 결과

> **증거 규칙 주석(ADR-050, 2026-11-06)**: 각 행의 "이전 기록"과 G1·G6·G8·G9 수치는 재현 스크립트와 원시 결과가 저장소에 없다. 그래서 **재현 스크립트 필요(결과만 있음), 참고값(재현 불가)**으로 낮춰 표기한다. 지우지는 않는다. 2026-11-10 이후 재현 스크립트로 다시 잰 결과는 각 행에 링크한 `spikes/` 폴더에 있다.

처음 측정(2026-11-04)은 개발 PC(WSL2), Bun 1.4.4, Docker(postgres:18.6, nginx 1.30/1.31)에서 했다. 실서버는 네이티브 Ubuntu 24.04(6코어 1.9GHz, AVX2 있음, RAM 62GB, ADR-033 '호스트 프로필')다. 호스트 재측정은 2026-11-11~12에 했다(G2·G4·G5·G7·G10은 [`spikes/host-remeasure`](../../spikes/host-remeasure/README.md), G3는 사용자가 따로 했다). G14는 ADR-051에 있다. k6 측정 기록은 저장소에 아직 없다.

| 관문 | 결과 | 설계 영향 |
|---|---|---|
| G4 DB 드라이버 | **통과, Bun.sql.** 2026-11-10 재현 스크립트로 개발 PC에서 다시 쟀고(기준 8개 3회, [spikes/g4-g10-db](../../spikes/g4-g10-db/README.md)) 2026-11-11 호스트 재측정도 PASS다. 이전 기록(2026-11-04, 참고값): Bun.sql, postgres.js 4.0.0, pg 모두 바인딩, 트랜잭션, `SKIP LOCKED` 1000행×8워커(중복 0), 늦은 완료 0행 거절, advisory 리더 선출을 통과했다. LISTEN 자동 재구독은 Bun.sql만 서버 재시작 뒤까지 복구했고, postgres.js 4.0.0은 재시작 뒤 복구하지 못했다(3.4.7은 복구) | 드라이버는 Bun.sql. SQLSTATE는 `errno`로 읽는다. NOTIFY 유실 보정(change_log 재조회)은 반드시 둔다 |
| G7 nginx | **①② 통과.** 2026-11-10 재현 스크립트로 개발 PC에서 다시 쟀고(Funnel 기준 10개 3회, [spikes/g7-nginx-realip](../../spikes/g7-nginx-realip/README.md)) 2026-11-11 호스트 재측정도 PASS다. 둘 다 Funnel 헤더를 흉내 낸 요청이었고, 실제 Funnel 경유는 2026-12-19 운영 확인 L4-6에서 봤다(런북 8-5절). 이전 기록(참고값): 공식 이미지 4종 모두 realip를 포함했고, 신뢰 대역 밖 헤더는 무시되며, 위조 헤더는 정규화됐다. WS 101, `limit_req` 429, 업스트림이 죽었을 때 정적 폴백 서빙도 확인했다. ③ TLS 자동화는 확인하지 않았다(이미지에 acme 모듈은 있다) | 직접 빌드할 필요가 없다. 내부 경로 차단은 대소문자를 무시하는 정규식(`location ~*`)으로 한다 |
| G10 Drizzle | **통과.** 2026-11-10 재현 스크립트로 개발 PC에서 다시 쟀고(기준 10개 3회, 새 DB 두 개의 스키마 덤프가 바이트 단위로 같다, [spikes/g4-g10-db](../../spikes/g4-g10-db/README.md)) 2026-11-11 호스트 재측정도 PASS다. 이전 기록(참고값): `generate --custom`으로 부분 인덱스, CHECK, 함수, 트리거를 적용했고 빈 DB에서 재현되고 멱등이며 두 마이그레이터가 모두 동작했다 | 운영 규칙 6개(tech-stack §11.1): push 금지 등 |
| G1 Cloudflare Tunnel (폐기, 이력) | **통과(임시 터널, Funnel에는 해당하지 않는다).** wss 업그레이드, 64KB/512KB 에코, close 1001/4408이 그대로 도달했고 `CF-Connecting-IP`가 붙었다. 유휴 ping이 없으면 약 126초에 1006으로 끊겼다(hb 25초면 유지). 에지는 클라이언트가 보낸 `X-Forwarded-For`, `True-Client-IP`를 지우지 않았고, 클라이언트가 보낸 `CF-Connecting-IP` 요청 헤더는 403(error 1000)으로 거부했다. 정식 Named Tunnel과 Access는 확인하지 않았다 | nginx 주소 헤더 정규화 필수, hb 25초 필수 |
| G2 Bun WS | **통과.** 2026-11-10 재현 스크립트로 개발 PC에서 다시 쟀다(82분 소크, 재접속 폭풍, 접속·해제 6만 회 모두 PASS, [spikes/g2-ws-soak](../../spikes/g2-ws-soak/README.md)). 2026-11-11 호스트 재측정(storm, churn, soak82m)도 PASS다. 호스트 소크 후반 약 59분은 호스트에서 무허가 프로세스가 6코어를 쓰던 구간과 겹쳤지만 지연이 나빠지지 않아 합격으로 두었다. 수 시간 소크는 82분으로 갈음했다(결과를 보기 전에 정했다). **Elysia와 `Bun.serve` 비교(2026-11-11, 34회, [spikes/g2-elysia-compare](../../spikes/g2-elysia-compare/ENV.md))**: 라우트 옵션 무시는 6/6 재현됐고, 최상위·네이티브 옵션은 끊기는 해도 `1006`만 보낸다. 이전에 본 최상위 옵션의 p99 악화는 재현되지 않았다. Elysia 위에 앱 큐를 올리려면 `ws.raw`로 내려가야 하고, 그러면 `Bun.serve`와 같은 수준이다. 이 결과로 ADR-053을 정했다. 이전 기록(2026-11-04, 참고값): 1000연결 22분 소크에서 RSS 기울기 +0.45MB/h, 유실 0. SIGTERM+bye 뒤 재접속 폭풍은 5초 안에 모두 복구했다. 앱 레벨 큐가 느린 소비자 10/10을 4408로 격리했다. `Bun.serve` 네이티브 `closeOnBackpressureLimit`은 1006으로만 끊었다 | 앱 레벨 큐 유지, `stop()` await 금지, 클라이언트는 4408 코드에 기대어 분기하지 않는다(느린 연결은 close 프레임을 받지 못한다), 서버 타임스탬프는 `Date.now()` |
| G3 Next on Bun | **조건부 통과.** 재현 스크립트·원시 결과는 [spikes/g3-next-on-bun](../../spikes/g3-next-on-bun/README.md)에 있다. 호스트에서 기준 1~5·8·9·10(2026-11-10~11)과 6·7·12·13(2026-11-12)이 3/3 통과했다. 요청을 처리한 직후 SIGTERM을 받으면 종료에 약 6초가 걸리는데 Node 22도 같았다. 운영 서버에서 수치를 다시 재는 일은 대기 중이다([배포 런북](../design/19-live-deploy-runbook.md) U8, 원시 결과는 `spikes/g3-next-on-bun/results/`에 넣는다). 2026-12-19 운영 확인에서는 컨테이너 기동, SSR 응답, 로그인 화면 동작을 봤고 `docker stop`이 0.15초, 종료 코드 143으로 끝났다(런북 8-5절, 수치 측정은 아니다). 로컬 WSL docker에서 최소 웹 이미지를 띄워 `/healthz` 200, CSP nonce, 종료 코드 143을 본 것(2026-12-18, [risks.md](../domains/risks.md) R-5·R-6)도 운영 재측정이 아니다. 이전 기록(2026-11-04, 참고값): 빌드, standalone(41MB), SSR, ISR, 재검증, Server Action, next-intl, next/image, 종료(143), Docker(341MB), HMR이 정상이었고 Bun이 Node 25보다 같거나 빨랐다(단일 측정). nonce CSP는 정적·ISR 페이지에서 하이드레이션을 깨뜨렸다 | **모든 페이지를 동적 렌더하고 nonce CSP를 유지한다. ISR은 포기한다**(10 §2). proxy matcher에서 `/healthz`, `/readyz`, `/metrics`, `/api`를 뺀다 |
| G5 지표 | **통과.** 2026-11-10 재현 스크립트로 개발 PC에서 쟀고([spikes/g5-metrics](../../spikes/g5-metrics/README.md)) 2026-11-11 호스트 재측정도 PASS다. Elysia 404에서 `derive`가 돌지 않아 404 지연이 빠지는 결함을 첫 실행에서 찾아 `onRequest` + `WeakMap`으로 고쳤다. 이전 기록은 아래 "기타" 행에 있다 | design/17 §3. `Bun.serve` 쪽 계측은 ADR-053에서 따로 확인한다 |
| G6 Grafana 임베드 | **통과(로컬).** Public dashboards가 다른 오리진 iframe에서 그려지고 편집, 탐색, 다른 대시보드는 막혔다. 쿼리는 패널에 저장된 쿼리만 돈다. 익명 Viewer는 임의 PromQL을 실행할 수 있었다 | 후퇴안 없음(ADR-007). `ALLOW_EMBEDDING=true`, sandbox `allow-scripts allow-same-origin`, `frame-src`에 공개 출처 1개 |
| G8 Envoy Gateway on k3d | **통과(로컬).** 라우팅과 WS 왕복을 확인했다. Gateway API v1.7.0 CRD와 EG v1.9.3 helm 설치는 CRD가 충돌해 우회 절차가 필요하다. 유휴 타임아웃 기본값은 무제한이고, 롤링 중에 `preStop sleep 5`를 함께 쓰면 새 연결 실패가 0/1156이었다(없으면 26/837) | 설치 절차, `streamIdleTimeout` 정책, `earlyRequestHeaders` 정규화, `directResponse` 404 (F17) |
| G9 Testcontainers | **통과(로컬).** 병렬 실행은 래퍼가 컨테이너 1개를 띄우고 `DATABASE_URL`로 공유한다. Ryuk 필수, 훅 타임아웃 60초. CI에서는 쓰지 않기로 했다(S1-6) | 08·09 |
| (G2 보조) Bun/Elysia | `await server.stop()`은 WS가 열려 있으면 교착한다. 그래서 `stop()`을 await 없이 부르고 `bye` + `close(1001)` 뒤 타임아웃까지 기다린다. 업그레이드 사전 검사, `ws.send` 반환값(-1/0), 두 경로 분리는 Elysia와 Bun.serve 모두 동작했다. 라우트 옵션 `backpressureLimit`의 차단 동작은 이 시점에 확인하지 못했다(앞선 측정에서는 무시됐다) | 앱 레벨 큐 상한 유지 |
| 기타 | `timingSafeEqual`은 길이가 다르면 예외를 던지므로 해시한 뒤 비교한다. `Bun.randomUUIDv7()`이 내장돼 있다(시간 정렬 확인). prom-client는 Bun에서 GC 지표 샘플이 없고 `eventloop_lag_seconds`가 0이었다. 별도로 설치한 `@sinclair/typebox`를 Elysia에 쓸 수 있다(typebox 1.x는 peer 범위 밖). 브라우저는 `Value.Check`만 쓴다(약 13.9KB gzip) | F16·F17에 반영 |

## 로컬 환경
2026-11-04 기준으로 로컬에 `psql`, `redis`, `k3d`, `kubectl`, `k6`가 없었다. 모두 Docker 컨테이너로 띄우거나 설치해서 쓴다(Docker 29.8은 있었다). Bun은 1.4.4로 맞췄다. 지금 로컬 Postgres와 이미지 확인은 Windows 개발 PC의 WSL2 docker로 한다(tech-stack §9).

## 대안과 기각 이유
- **Node 중심 스택(Fastify/Nest + Vitest)**: 근거 자료는 더 많다. 하지만 Bun의 가벼움과 런타임 하나라는 이점, 이미 확정한 Elysia 선택(ADR-004)을 되돌려야 한다.
- **처음부터 Go나 C#으로 ws-gateway를 만든다**(측정은 위 절): 안정성 걱정은 없지만 타입 공유를 포기하고 언어가 둘이 된다. 위험은 관문으로 관리하기로 했다.
- **Better Auth / Auth.js**: 개발은 빠르지만 세션 스키마를 라이브러리가 정해 버려 설계와 부딪힐 수 있다.
- **Turborepo / Nx**: 빌드 캐시가 이득이 되는 건 규모가 커졌을 때다. 지금은 비용만 든다.
- **Vitest**: 기능은 많지만 Node 중심(`^22.12`/`^24`)이라 Bun 런타임과 시험 환경이 두 벌이 된다.

## 결과
- 얻는 것: 스택 미결이 한 표로 닫힌다. 근거가 부족한 곳은 관문으로 드러나 있어 "조용한 가정"이 없다. 의도한 이탈이 기록으로 남는다.
- 치르는 것: 구현 초기에 관문 열 개 이상을 통과해야 한다. 두 선택(web을 Bun으로 실행, nginx)은 추천보다 위험이 커서 관문 비용이 더 든다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 관문이 많아 구현 착수가 늦어진다 | 단계 0에서 스파이크를 병렬로 돌린다. G1·G2를 먼저 하고 나머지는 해당 기능을 만들기 직전에 한다 |
| 관문이 실패하면 재설계가 줄줄이 이어진다 | 관문마다 대안을 미리 정해 둔다. 프로토콜을 언어 중립 스키마로 두어 G2 실패 비용을 줄인다 |
| 조사 뒤에 버전이 바뀐다 | 구현을 시작할 때 다시 조회하고 잠금 파일을 커밋한다 |
| 조사가 놓친 호환성 문제 | 관문은 "문서 읽기"가 아니라 **실제로 돌려서** 통과시킨다 |

## 검증 방법
- 각 관문의 통과 기준(tech-stack.md §11)을 시험으로 남기고 결과를 이 ADR에 더한다. 지금까지의 시험과 원시 결과는 `spikes/` 아래 관문별 폴더에 있다.
- 구현을 시작할 때 tech-stack.md의 버전을 다시 조회해 갱신한다. TypeScript는 2026-11-16에 다시 조회해 7.0.2로 올렸다.

## 실서비스라면
Node LTS와 검증된 프레임워크 조합을 기본으로 하고, 새 런타임은 관문 대신 카나리 같은 단계적 도입으로 위험을 줄인다. 프록시는 매니지드 로드밸런서를, 인증은 검증된 인증 서비스를 쓴다.

## 재검토 조건
G2가 실패할 때(호스트에서 `Bun.serve` 구현이 기준을 넘지 못할 때). G14(원래 G1) 결과가 뒤집힐 때. Next.js가 Bun을 공식 지원하거나 반대로 지원하지 않는다고 밝힐 때. Drizzle 1.0이 안정화될 때.

## 관련 ADR
ADR-001, ADR-002, ADR-003, ADR-004, ADR-007, ADR-008, ADR-014, ADR-017, ADR-051, ADR-052, ADR-053

## 개정 이력
- 2026-11-04: 작성. 스택을 확정하고 ws-gateway 언어 비교 측정과 관문 로컬 실측을 기록했다. 같은 날 Bun 지연 수치를 `Date.now()` 기준으로 다시 재 정정했다.
- 2026-11-05: 진입을 Cloudflare Tunnel에서 Tailscale Funnel로 바꿨다. G1을 폐기하고 G14를 더했다.
- 2026-11-06: 엔진 언어 표의 출처인 에이전트 가이드는 로컬 전용 파일이고 추적 대상이 아니라고 정정했다. 측정 수치에 ADR-050 증거 규칙 주석을 달았다.
- 2026-11-10~11: G2·G3·G4·G5·G7·G10 재현 스크립트 결과와 Elysia 대 `Bun.serve` 비교를 반영했다.
- 2026-11-14: G14 행에 ADR-051 Accepted를 반영했다.
- 2026-11-16: '정규식 규칙'은 계층 규칙에만 맞고 CQRS는 `check-cqrs`가 맡는다고 정정했다(design/01 §5, DV-004). 경계 검사는 TS 7.0.2와 함께 swc 파서로 돈다고 적었다(tech-stack §9, DV-003).
- 2026-12-19: G3 행에 운영 재측정 대기(런북 U8)와 로컬 WSL docker 확인을 적었다.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 내용상 고친 것은 다음과 같다. 확정된 핵심 표에 현재 버전과 구현 상태 열을 더했다. CI가 amd64 단일 빌드라는 것(DV-069)과 프론트 라이브러리를 아직 넣지 않은 것(DV-072, TD-17 17-4)을 적었다. 2026-11-16 정정(`check-cqrs`)을 도구 행과 '조사 결과로 바뀐 이전 결정' 표 본문에 반영했다. 엔진 언어 표와 다른 곳을 "Elysia"에서 "Bun, 소켓 계층은 `Bun.serve`(ADR-053)"로 고쳤다. 관문 표에 2026-12-22 상태 열을 더했다. G2·G4·G7·G10의 "호스트 재측정은 아직"을 2026-11-11 호스트 PASS로 고쳤고(`spikes/host-remeasure`), G2 판정을 '조건부 통과'에서 '통과'로 바꿨다(tech-stack §11.1). G3에 호스트 기준 1~13 결과와 2026-12-19 운영 확인을, G7에 2026-12-19 L4-6 Funnel 실경유 확인을 더했다(런북 8-5절, risks R-7·R-8). G5 행을 새로 넣었다. 재검토 조건의 G1을 G14로 바꿨다. 앞뒤 점검: 관측 행에서 k6를 S7로 적은 것을 11-plan대로 S9(S9-2·S9-6)로 고쳤다.
