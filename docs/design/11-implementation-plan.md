# 11. M1 구현 계획

M1(사이트 셸 + 방명록·이모지 + 이벤트 시각화 + WebSocket + 지표 + 정적 폴백)을 **작업 단위·순서·완료 기준**으로 나눈다.
입력: [spec](../../specs/portfolio-site.spec.md)(FR·AC), 설계 문서 00~12, 관문 G2~G14(G1 은 폐기, [tech-stack.md](../domains/tech-stack.md) §11, ADR-023).

> 다이어그램 해당 여부 — 순서도(의존 그래프)·시퀀스(작업 한 건의 절차)·간트형 단계도를 쓴다. **클래스·상속 구조는 해당 없음**: 이 문서는 코드가 아니라 작업 순서를 다룬다(코드 구조는 00·01).

## 1. 원칙

| 원칙 | 내용 |
|---|---|
| 수직 조각 | 층(DB→API→UI)별로 쌓지 않고, **기능 하나를 끝까지 통과**시킨 뒤 다음으로 간다. 첫 조각 = "익명 글 작성이 outbox→읽기 모델→화면까지" |
| 관문 먼저 | 설계를 바꿀 수 있는 G14(구 G1)·G2 를 맨 앞에서 실행으로 통과시킨다 |
| 완료 = 검증 | 각 작업의 완료 기준은 **실행 가능한 검사**(시험·명령)로 쓴다. "구현했다"는 완료가 아니다 |
| 작게 합친다 | 작업은 PR 한 개에 담길 크기(대략 하루 이내). 큰 작업은 쪼갠다 |
| 회귀 가드 | 버그를 고칠 때 "고치기 전엔 실패하는" 시험을 먼저 둔다(08) |
| 문서 동기 | 설계와 다르게 구현해야 하면 **코드 전에 문서·ADR 을 고친다** |
| 편차·추적 기록 | 설계를 고친 구현 중 발견은 **[편차 로그](../deviation-log.md)에 한 줄**, 작업 완료 시 **[추적표](../traceability.md)의 AC 행**(시험·코드·상태)을 채운다. 이 둘은 '설계 우선 + AI 구현' 방식이 실제로 작동했는지의 증거다 |

## 2. 단계 지도

```mermaid
flowchart LR
    S0["S0 관문 스파이크<br/>G14 G2 G3 G4 G5 G7 G10"]
    S1["S1 기반 골격<br/>저장소 · kernel · config · db · CI"]
    S2["S2 identity<br/>익명 세션 · GitHub 로그인"]
    S3["S3 첫 수직 조각<br/>글 작성 → outbox → 읽기 모델 → 목록"]
    S4["S4 실시간<br/>change_log · ws-gateway · 재접속"]
    S5["S5 웹 UI<br/>셸 · i18n · 방명록 · 흐름 시각화"]
    S6["S6 나머지 기능<br/>반응 · 수정/삭제 · 신고/숨김"]
    S7["S7 관측<br/>지표 · Prometheus · Grafana 임베드 G6"]
    S8["S8 운영 경화<br/>프록시 · 폴백 G11 · 백업 G12 · k3d G8"]
    S9["S9 인수<br/>AC 전수 · 부하 · 집 PC 단일 호스트"]
    S0 --> S1 --> S2 --> S3 --> S4 --> S5 --> S6 --> S7 --> S8 --> S9
    S3 -.->|"병행 가능"| S5
    S4 -.->|"병행 가능"| S7
```

점선은 병행 가능 구간이다. 1인 개발이면 순서대로 간다.

## 3. S0 — 관문 스파이크

목표: **설계를 뒤집을 수 있는 불확실성을 실행으로 지운다.** 결과는 ADR-022/023 에 추가하고, 스파이크 코드는 `spikes/` 에 보존한다(수치의 증거 — ADR-050; 제품 코드는 아니다).

| 작업 | 관문 | 실행 위치 | 완료 기준(검사) | 실패 시 |
|---|---|---|---|---|
| S0-0 호스트 프로필 | — | 호스트 | CPU(모델·코어·클럭·**AVX2**)·RAM·디스크(종류·여유)·OS 를 기록한다. **실측값은 이미 ADR-033 '호스트 프로필'에 있다**(Xeon Bronze 3204 6코어 1.9GHz·AVX2 있음, RAM 62GB, NVMe SSD 3개, 네이티브 Ubuntu 24.04.2). 남은 것은 **호스트에서 G2·G3·G14 와 k6 를 다시 재는 것**(개발 PC 수치는 참고용)이고, 병목은 메모리가 아니라 6코어의 코어당 클럭이다 | 값이 ADR-033 과 다르면 ADR-033 을 먼저 고친다 |
| S0-1 Funnel 경로 | **G14** (구 G1 폐기) | 호스트 | `tailscale funnel` 로 노출한 에코 서버에 WebSocket 연결·메시지 왕복 성공, 유휴 타임아웃·하트비트 주기·대역폭 체감·**클라이언트 IP 확보 여부**·재시작 후 주소 유지·인증서 갱신을 기록한다(design/02 §7) | SSE 대체 설계(ADR-003 후속) / IP 미확보 시 속도 제한을 세션/계정 기준으로만 |
| S0-2 Bun WS 안정성 | **G2** | 개발 PC → 호스트 재측정 | 목표 연결 수에서 **소크(수 시간) 메모리 비증가**, 재접속 복구, 앱 레벨 송신 큐 상한이 느린 소비자를 끊음(`4408`), Elysia 라우트 옵션 vs `Bun.serve` 지연 비교 | WS 부분만 `Bun.serve`, 또는 Go 교체 |
| S0-3 Next on Bun | **G3** | 개발 PC → 호스트 재측정 | 빌드·`standalone` 실행·SSR·`next-intl`·이미지 최적화 정상 | web 만 Node 22 |
| S0-4 DB 드라이버 | **G4** | 개발 PC | Drizzle 호환·트랜잭션·`LISTEN/NOTIFY` 전용 연결·`SKIP LOCKED` 경쟁 시험 통과 | 후보 교체 |
| S0-5 지표·로깅 | **G5** | 개발 PC | `/metrics` 에 요청 수·지연·적체 지표, 식별자 레이블 없음 | 후보 교체 |
| S0-6 nginx | **G7** | 개발 PC (Funnel 경유 확인은 호스트) | `nginx -V` 에 `realip`, 클라이언트 주소 헤더 정규화, TLS 방식 결정 | 모듈 포함 이미지 |
| S0-7 마이그레이션 | **G10** | 개발 PC | `generate --custom` raw SQL 로 부분 인덱스·어드바이저리 락 객체 생성, 빈 DB 에서 재현 | SQL 직접 관리 |
| S0-7b 모듈별 마이그레이션 | **G10b** (ADR-052 결정 7) | 개발 PC | 모듈 둘이 각자 폴더·이력 표로 적용, 순서를 바꿔도 덤프 동일, 한 모듈 재적용이 다른 모듈에 불변, 한 모듈 폴더만으로 단독 적용, 3회 동일. **기준은 시험 전 README 에 고정·커밋** | **통과(개발 PC, 2026-11-11, `5ddc47d`)**. 실패했다면 ‘집계 유지’ 로 복귀·결정 2 재결정이었다. 실제 모듈·GRANT 단계와의 결합은 S1-4 에서 확인 |
| S0-8 컨테이너 격리 결정 | (신규 관문 아님, 10 §5) | 호스트 | rootless Docker 또는 `userns-remap` 중 하나를 S0 에서 정한다(**기본값 제안: rootless**, 안 되면 `userns-remap`). compose 기본 강화(`cap_drop: [ALL]`·`no-new-privileges`·읽기 전용 FS)가 Bun·nginx·Postgres 이미지에서 기동하는지 확인 | 강화 항목별로 예외 기록 후 진행 **호스트 시험함(2026-11-13): rootless 기동·강화 옵션 확인, [ADR-054](../adr/ADR-054-container-isolation-rootless.md) Accepted(2026-11-13)** |

- 순서: **S0-0 이 맨 앞**(호스트 값이 이후 측정의 기준), 그다음 **S0-1·S0-2**(설계를 바꿀 수 있는 크기), 나머지는 병렬.
- 소크(S0-2)는 오래 걸리므로 **먼저 띄워 두고** S1 을 진행한다. 결과는 S4 시작 전에 필요하다.
- G9(선택)는 **S1-6**(CI 시험 DB 환경 결정)에서, G6 은 S7-3, G8 은 S8-5, G11 은 S8-3, G12 는 S8-4 에서 처리한다.

### S0 잔여 항목 (2026-11-13 기준 — S1 시작을 막지 않는다)

S0 의 측정·결정은 아래를 뺀 전부 끝났다(G2~G5·G7 ①②·G10·G10b·G11 은 개발 PC·호스트 모두, G3 는 기준 1~13 호스트, S0-8 은 호스트 시험). 남은 것은 **시간이 지나야 하거나, 호스트 재부팅·Funnel 개방·사용자 판단이 필요한 것**이라 지금 끝낼 수 없다. 각 항목은 끝내는 조건을 가진다.

| 항목 | 상태 | 왜 지금 못 끝내나 | 끝내는 조건 · 시점 | 영향 |
|---|---|---|---|---|
| G14 ⑥ 인증서 갱신 | 만료일만 기록(2027-01-15 이후 관찰 예정) | 갱신은 만료 전에 일어난다 — 시간이 지나야 한다 | Funnel 을 켜고 `openssl s_client` 로 `notBefore` 가 바뀌었는지 본다. 2027-01-15 이후 | 운영 중 인증서 만료 경보 설계(관측성) |
| G14 호스트 재부팅 후 주소 | **관찰됨**(2026-12-19) | 서버를 4~5회 재부팅했고 마지막 부팅 뒤 Funnel 설정·주소(`https://qd.tail91f132.ts.net` → `127.0.0.1:28080`)가 그대로였다. 공개 주소 `live:check` 6/6, 감시 기준 마지막 회차 끊김 약 1분 40초 이하([런북 8-5절](19-live-deploy-runbook.md)) | — | 장애 복구 런북(재부팅 후 공개 경로) |
| G14 대역폭 시간 변동의 원인 | 미결(3차: 개발 PC 2.02MB/s 로 다시 높아져 ‘사용량 제한’ 가설이 약해짐) | 몇 시간~며칠에 걸친 반복 측정이 필요 | 시각을 달리한 반복(예: 하루 6시점) 후 회복 여부 | 계획값은 0.5~2.5MB/s 범위 그대로(ADR-051 결정 5) |
| G14 출발지별/전체 합계 상한 | 미결(동시 시험이 두 번 성립 안 함) | 1차는 서버 쪽 `ECONNRESET`, 3차는 측정 시각 불일치 | 두 출발지(개발 PC·휴대폰)에서 **같은 순간** 병렬 다운로드. `ECONNRESET` 원인(서버 `Bun.serve`·Funnel) 먼저 분리 | 동시 접속 50명 상한의 전송량 분할 설계 |
| G7 Funnel 실경유·IPv6·compose 대역 | 미실행(헤더 흉내까지) — 결과: 대기([런북](19-live-deploy-runbook.md) L4-6) | Funnel 개방과 nginx compose 구성이 필요 | S8 배포 구성이 생긴 뒤 Funnel→nginx→원점 경로에서 클라이언트 IP 확보 확인 | ADR-008 원 접속 주소 신뢰 |
| 수 시간 소크 | 82분으로 갈음(결과 전 결정, G2 README) | 0.5MB/h 이하 누수는 구분 못 함 | S4 이후 운영 중 RSS 관찰, 또는 필요 시 3시간 30분 소크 | ws-gateway 메모리 예산 |
| G2 Elysia 비교의 호스트 재측정 | 제외(ADR-053 결정) | 약 85분, 호스트 G2 PASS | **호스트에서 `Bun.serve` 구현이 기준을 못 넘을 때만**(S4-2 통합 시험) | 없음 |
| S0-8 컨테이너 격리 | 시험함, [ADR-054](../adr/ADR-054-container-isolation-rootless.md) **Accepted**(2026-11-13) | 사설 대역 송신 차단·재부팅 후 유지·실제 compose 는 미시험 | 이후 S8 compose 작성 때 실제 서비스로 재확인. AppArmor 프로필(sudo)·Docker 정적 바이너리 체크섬 고정 | 컨테이너 강화 옵션의 서비스별 예외 |
| 호스트 무결성 점검 | 미실시(**사용자 직접**) — 결과: 대기([런북](19-live-deploy-runbook.md) U0) | 2026-11-11 G2 소크 중 컨테이너의 무허가 프로세스(CPU 6코어 점유)가 확인됨. 정체·침입 경로 미확인 | 프로세스·cron·systemd·컨테이너·자격증명 점검. **서버에 배포하기 전(S8)** 필수 | 서버 측정값 전체의 전제, 배포 신뢰 |
| 호스트 위생(사용자 판단) | 미확인 | 점검 시 `0.0.0.0` 로 열린 3306·13306(MySQL)·3389·445·139 가 보였음. 공유기 포워딩 여부는 서버에서 못 봄 | 공유기 포트포워딩 확인, 침해된 `gitea-compromised` 컨테이너·이미지 정리 여부 결정, 이 PC 의 서버 접속 허용 키 중 불필요한 것 삭제, 다른 PC 의 ssh 로그인 실패(원인 미확인) | 호스트 보안 기준선 |

- **게이트**: S1(기반 골격)은 위 항목과 무관하게 시작한다(S1 의 의존은 G4·G10·G10b 이고 모두 PASS). 위 항목이 걸리는 단계는 영향 열과 같다 — 특히 **호스트 무결성 점검은 S8 배포 전에 끝낸다.**
- 증거: 호스트 재측정 [`spikes/host-remeasure`](../../spikes/host-remeasure/README.md), G14 [`spikes/g14-funnel`](../../spikes/g14-funnel/README.md)·[ADR-051](../adr/ADR-051-funnel-g14-measurement-results.md), S0-8 [`spikes/s0-8-rootless`](../../spikes/s0-8-rootless/ENV.md).

## 4. 작업 목록

각 작업: **ID · 내용 · 의존 · 완료 기준 · 연결 요구**. 검증 등급은 [08](08-test-strategy.md) 표기(L1~L3).

### S1 — 기반 골격

> **상태(2026-11-28): S1-1~S1-18 전 행 구현·CI 12잡 통과.** 마지막 11행(S1-7~16·18)은 한 런(`s1-batch`)에서 5웨이브로 처리했다. 로컬 실환경 확인(WSL2·Docker, compose init → 마이그레이션 → api/worker 기동 → SIGTERM)은 [TD-8 8-8](../domains/tech-debt.md) 로 닫았다. **CI 실증(2026-11-28)**: 의도적 위반 PR(#2)에서 `arch` 가 `B4-deep-module`·`B13-impl-module` 로, 변조 PR(#3)에서 `migration-immutable` 이 빨강이 됐고 정상 PR(#1)은 12잡 통과했다(TD-4 닫힘). SIGTERM 중 `/readyz` 503 구간은 2026-11-28 WSL2 에서 관찰했고 구간이 없음을 발견해 `DRAIN_DELAY_MS` 로 고쳤다([DV-036](../deviation-log.md)).

| ID | 내용 | 의존 | 완료 기준 |
|---|---|---|---|
| S1-1 | 저장소 골격(01 §1), Bun 워크스페이스, `tsconfig`, Biome, `.env.example` | S0 | `bun install && bun run check`(현재 구성 lint·typecheck) 통과, AC-032(`bun test` — `check` 밖) |
| S1-2 | `packages/kernel`: `Result`, `AppError` 계층, `AggregateRoot`, `DomainEvent`, 포트 인터페이스 | S1-1 | 오류 계층·`Result` 단위 시험(L2), 오류→HTTP 매핑 표 시험 |
| S1-3 | `packages/config`: 환경변수 스키마·검증·`_FILE` 지원 | S1-1 | 필수 누락 시 기동 실패 시험, 비밀값이 로그에 안 나옴 |
| S1-4 | `packages/db`: 풀·`UnitOfWork`·**모듈 폴더 목록을 받는 마이그레이션 실행기**(모듈별 이력 표, ADR-052), 첫 마이그레이션(스키마 생성) | S0-4, S0-7, S0-7b | 빈 DB 에서 마이그레이션 재현, 롤백 없이 순방향만, AC-023. **`migration immutable` 잡(09 §CI)이 적용된 파일을 고친 변경과 과거 `when` 의 새 항목을 실제로 거절함**(고치기 전 실패 → 통과 순서로 시험, ADR-050) |
| S1-5 | 그래프 규칙 `.dependency-cruiser.cjs`(B1·B2·B4·B6~B10·B13·B14 — swc 파서, B10 = `@pf/infra` 격리, B13 = 계약만 의존, B14 = 모듈은 identity 를 호출하지 않는다) + `scripts/check-cqrs.ts`(B3 — 선언·usecase 방향) + `scripts/check-purity.ts`(B9·B11 + 시간·난수) + 실행기 `bun run arch`(`scripts/arch.ts` — B5·비공허성 가드). 규칙별 수단·범위는 01 §5 수단 표 | S1-1 | 규칙마다 위반 픽스처에서 그 규칙 ID 가, 통과 픽스처에서 무위반이, 빈 트리에서 0건 가드가 `bun test` 로 확인되고 `bun run arch` 가 위반 시 종료 1(로컬 — CI 배선은 S1-6) |
| S1-5b (가칭 — 이름·위치는 사용자 확정 대기) | `scripts/check-purity.ts` 의 판정 엔진을 정규식에서 swc AST(`parseSync`) 순회로 교체(`scanPurity` 시그니처·`PURITY_RULE_IDS`·위반 모양 불변) + 규모 시험 삭제 + 01 §5 문서·편차 로그(DV-008) 정리 + `scripts/arch.ts` 의 Windows 경로 구분자 정규화. 정본은 [tech-debt TD-1·TD-2·TD-3](../domains/tech-debt.md) | S1-5 | `bun test` 전체 초록 · `bun run check`·`bun run arch` 종료 0 · m-2 표기 6종 양성 시험이 정규식 엔진에서는 빨강 · `rg "표현할 수 없다" docs/design/01-repository-structure.md` 0건 |
| S1-6 | CI 골격: PR 검사(린트·타입·경계·단위·통합·`bun audit --audit-level=high --prod`·migration immutable — 잡 7개 `.github/workflows/ci.yml` + 공유 액션 `setup-bun`) + **G9 결정**(CI 시험 DB 는 서비스 컨테이너 `postgres:18` + `TEST_DATABASE_URL` 로 확정, CI 러너에서 Testcontainers 는 미확인·미채택) + [TD-4](../domains/tech-debt.md) H-1~H-6 반영(H-1 `depcruise` CLI 없음 · H-2 캐시 키 os·arch·`bun.lock` 해시 · H-3 재시도 없음 · H-4 위반은 `(apps\|modules\|packages)/<x>/src/` 아래 · H-5 `fetch-depth: 0` + `--base origin/<대상>` · H-6 서비스 컨테이너 URL) | S1-5 | PR 에서 초록, 의도적 위반 PR 에서 빨강(로컬 재현으로 갈음했다가 **2026-11-28 CI 에서 실증**(PR #2 `arch` 빨강·PR #3 `migration-immutable` 빨강), [DV-018](../deviation-log.md)), 시험 DB 방식 결정 기록 |
| S1-18 | **계약 패키지·버전·추출 게이트** (ADR-052): 모듈별 `@pf/<m>-contract` 골격, `@pf/protocol` 에서 모듈별 이벤트·DTO 분리(지금은 옮길 실물이 없어 대상 정의와 01 §5 B13 칸 문구로만 실현 — DV-032), 골든 JSON 변경 시 `package.json` 버전 상승 검사(`bun run check:contract-version`), 모듈별 **격리 타입체크(필수)**·번들 검사 — 번들만으로는 `import type` 의존 누락을 못 본다(G11 기준 4). **B14 SQL 절 — 모듈 마이그레이션 SQL 이 다른 모듈의 스키마 객체를 참조하는지 검사(S1-5 에서 이관, DV-005)** | S1-5 | 버전 안 올린 계약 변경이 CI 에서 실패, 모듈 하나가 선언한 계약·kernel 복사본만으로 타입체크·번들 통과, **다른 모듈 표를 참조하는 마이그레이션이 CI 에서 실패** |
| S1-14 | `AuditWriter` 포트(kernel)·`PostgresAuditWriter`·`DetailValidator`·`events.audit_log` 마이그레이션(추가 전용, 인덱스 3종)·`classification.ts` 등급 등록 | S1-4, S1-8 | 행위 롤백 시 감사 행도 사라지는 통합 시험, 금지 키 거부 시험 (근거: ADR-027, EV-14, AC-020, FR-090) |
| S1-15 | 비밀 스캔: CI `secret-scan` 잡(gitleaks 8.30.1 CLI 로 확정·검출 시험) + `.githooks/pre-commit` 안내, `.gitignore`(`.env`·`secrets/`·`incidents/`) 점검 | S1-6 | 시험용 비밀 패턴이 CI 에서 검출되어 PR 실패, 정상 PR 은 통과 (근거: ADR-028, AC-027, FR-110) |
| S1-16 | **추적표 점검**: `docs/traceability.md` 와 명세·시험 이름의 정합 검사(`bun run check:trace`) — 추적표의 AC 가 명세에 존재하는지, `검증` 상태인 AC 에 시험 이름이 있고 시험 파일에 그 이름이 존재하는지, 시험 이름이 존재하지 않는 AC 를 가리키지 않는지 | S1-1 | 없는 AC 를 가리키는 시험·시험 없는 `검증` 행을 CI 가 실패시키는 시험, 추적표 AC 집합과 명세 AC 집합이 일치(현재 40개 — DV-025) (요구: AC-032) |
| S1-17 | **편차 로그·PR 틀**: `docs/deviation-log.md` 운영 규칙, PR 템플릿에 '설계와 달랐나? → 편차 로그 ID' 체크 항목, 첫 PR 에서 로그 형식 시험 | S1-1 | PR 템플릿에 체크 항목 존재, 로그 표 열 수 점검(링크·표 검사 잡)이 CI 에서 통과 (요구: ADR-050) |
| S1-13 | 컬럼 보호 등급 맵(`classification.ts`)과 `check:classification` — 테이블 추가 때마다 갱신 | S1-4, S1-5 | 분류 없는 컬럼을 추가하면 CI 실패, ENC 컬럼은 FieldCipher 경로만 (근거: ADR-026, AC-024, FR-100) |
| S1-12 | `FieldCipher` 포트 + AES-256-GCM 구현(`packages/infra/crypto`), 키링 로더·키 ID 선택, 단위 시험(왕복·AAD 불일치·변조·iv 중복·회전 멱등) | S1-3, S1-8 | 시험 통과, `pg_dump` 에 평문 센티널 부재 (근거: ADR-026, AC-018, AC-034, FR-025, FR-101, FR-102) |
| S1-8 | `packages/kernel/ports`(`RateLimiter`·`PresenceCounter`·`KeyValueCache`·`EventTransport`) + `packages/infra` 메모리/Postgres 어댑터 + 포트 계약 시험 스위트 | S1-2 | 두 어댑터가 같은 계약 스위트 통과, `usecase` 가 `@pf/infra` 를 임포트하면 B10 으로 CI 실패 (근거: ADR-024) |
| S1-7 | 로컬 compose(02): postgres, 개발 모드 기동 + **조립 루트·생명주기 골격**(기동 순서·종료 순서, `ShutdownCoordinator`) + 시드/CLI 프레임(`db:seed`, `worker <cmd>`) | S1-4 | `bun run dev` 로 api·worker 기동, api `/readyz` 성공, SIGTERM 시 종료 순서대로 정리 |
| S1-9 | `packages/protocol`: TypeBox 스키마(REST·WS·이벤트)·상수(`ENTRY_BODY_MAX_CHARS` 등)·`gen:schema`(JSON Schema 내보내기)·골든 JSON(`packages/protocol/golden/`) 골격 | S1-1 | `gen:schema --check` 통과, 골든 왕복 시험(L2), 별도 `@sinclair/typebox` 0.34 사용(`typebox` 1.x 금지) |
| S1-10 | `packages/testkit`: `FakeClock`·`FakeIdGenerator`·`TestDb`·`FaultInjector`(`failAt`/`delayAt`/`Gate`)·하니스(Unit/Module/Chaos/Api/Gateway) | S1-4 | 하니스로 빈 시험이 돌고, 주입 지점 상수 목록이 F16 §13.6 과 일치 |
| S1-11 | 관측 기반: 구조화 로그·`trace_id` 전파·마스킹, `/healthz`(전 앱)·`/readyz`(api·ws-gateway·web; **worker 는 `/healthz` 만**) | S1-7 | 로그에 IP·본문·토큰 없음(시험), DB 중단 시 api readyz 503·healthz 200 |

### S2 — identity
| ID | 내용 | 의존 | 완료 기준 | 요구 |
|---|---|---|---|---|
| S2-1 | `identity` 도메인·포트·어댑터: 세션 발급/조회/폐기, 토큰 해시. **B3 어댑터 스키마 객체 대조(S1-5 에서 이관 — 01 §5, DV-005)** | S1 | 토큰 원문이 DB 에 없음(시험), 만료·`last_seen_at` 1시간 갱신 | FR-010 |
| S2-2 | `GET /api/me` (익명 세션 발급), 쿠키 속성 | S2-1 | 쿠키 없음→발급, 있음→유지, 속성 일치 시험 | FR-010 |
| S2-3 | GitHub OAuth(PKCE+state), 콜백 검증, 세션 회전 + **로그아웃(ID-07, `POST /api/auth/logout`)·표시 이름 변경(ID-08, `PUT /api/me/profile`)** (2026-11-28 사용자 확정 — 계획 공백이던 두 기능을 이 행에 포함) | S2-2 | 콜백 검증 순서도(06 §3.2)의 모든 분기 시험, `returnTo` 오픈 리다이렉트 차단, 로그아웃 후 기존 쿠키가 새 익명 세션으로 처리(재호출 멱등), 표시 이름 2~20자·`Idempotency-Key` | FR-011 |
| S2-4 | 관리자 허용목록 판정, `RequireAdmin` | S2-3 | 숫자 ID 허용목록 시험 | FR-012 |
| S2-5 | 가드 체인(Origin·Session·RateLimit·Schema·Authorization) | S2-2 | 03 §7.1 순서도 분기별 시험. 속도 제한은 `PUT /api/me/profile` 에 배선(2026-12-24), 수치 확정은 S6-4 | FR-024 일부 |
| S2-6 | `RevokeSessions` usecase + `worker admin revoke-sessions`(`--all`\|`--user`\|`--session`, `--dry-run`, `--yes`), 감사 `admin.sessions_revoked` | S2-1, S1-14 | 폐기 후 기존 쿠키가 새 익명 세션으로 처리, private `4401`, 롤백 시 감사 행 없음, 멱등. **구현(2026-12-24, private `4401` 은 S4)** | ADR-028, ID-11, AC-022, FR-013 |

#### S2 착수 정리 (2026-11-28)

**S1 이 이미 닫은 것(S2 가 그대로 쓴다):** kernel(`Result`·`AppError`·`Clock`·`IdGenerator`·`AuditWriter`), `@pf/db` 의 `UnitOfWork`(`PostgresUnitOfWork`; kernel 에는 없다), config 로더·`_FILE`, db 풀·UoW·모듈별 마이그레이션 실행기, `events` 모듈(감사 기록), `FieldCipher`, 구조화 로그·`/healthz`·`/readyz`, 경계 검사 일체(`arch`·CQRS·purity·classification·계약 버전), testkit(`FakeClock`·`TestDb`·`FaultInjector`), CI 12잡.
**S2 에서 처음 생기는 것:** 첫 제품 모듈(`modules/identity`), 첫 HTTP 라우트(Elysia `1.4.30` 은 의존에만 있고 라우트는 아직 없다), 첫 쿠키, 첫 외부 호출(GitHub), 첫 `identity` 마이그레이션.

**착수 전 준비(작업 행이 아니라 입력):**

| # | 준비 | 담당 | 근거 |
|---|---|---|---|
| P1 | **GitHub OAuth 앱 등록(개발용)** — callback `http://localhost:8080/api/auth/github/callback`, `GITHUB_CLIENT_ID/SECRET` 을 `.env` 에 둔다(운영용 앱은 S8 에서 별도). S2-3 시작 전까지 | 사용자 | 02 §6, 명세 체크리스트 |
| P2 | **설정 키 추가** — api 스키마는 `DATABASE_URL`·`API_PORT` 에 더해 S2-2 가 `SESSION_COOKIE_NAME`·`COOKIE_SECURE`·`SESSION_TTL_DAYS` 를, S2-3 이 OAuth 키(`GITHUB_*`·`OAUTH_STATE_SECRET`)를, S2-4 가 `ADMIN_GITHUB_IDS` 를 더해 가진다(`apps/api/src/config.ts`). `PUBLIC_ORIGIN`·`SESSION_COOKIE_NAME`·`SESSION_TTL_DAYS`·`GITHUB_CLIENT_ID/SECRET`·`GITHUB_REDIRECT_URI`·`OAUTH_STATE_SECRET`(32B 이상, 비밀)·`ADMIN_GITHUB_IDS`(숫자 ID) | S2-1·S2-3·S2-4 가 각자 | 01 §8 |
| P3 | **TD-6 이월분** — B3 어댑터 스키마 객체 대조, `port-kinds.json`·`cqrs-exceptions.json` 형식 확정(실제 모듈이 처음 쓴다), B6 조립 경로 모호점 | S2-1 | [tech-debt TD-6](../domains/tech-debt.md), DV-005 |
| P4 | **분류 맵 등록** — `identity.session`·`user_account`·`request_key` 의 컬럼 등급을 `classification.ts` 에 먼저 올린다(없으면 `check:classification` 이 실패) **(2026-11-30 올림 — 판정은 S2-1 `schema.ts` 부터)** | S2-1 | S1-13, ADR-026 |
| P5 | **PR 흐름 시작** — S2 부터는 `feat/…` 브랜치 → PR → squash. 첫 PR 에서 `migration-immutable`(PR 전용)이 처음 돈다 | 사용자 | 09 §4, TD-4 |

**작업별 산출물** (설계 정본: [F10 identity](features/10-identity.md), [06 인증](06-auth.md), [03 API](03-api-contract.md)):

| ID | 만들 것 | 핵심 설계 결정(이미 확정) | 시험으로 보일 것 |
|---|---|---|---|
| S2-1 | `modules/identity`: domain(`Session`·`UserAccount`·`TokenHash`·`ActorKey`…)·service(`SessionPolicy`·`DisplayNamePolicy`…)·port(`SessionRepository`·`SessionLookup`·`TokenGenerator`·`TokenHasher`)·`PgSessionRepository`·`Sha256TokenHasher`·usecase `IssueAnonymousSession`·`ResolveSession`·`TouchSession`, `identity` 마이그레이션(`session`·`user_account`·`request_key`) | 토큰 32B CSPRNG base64url, DB 는 SHA-256 해시만(`bytea` 유일). 만료 = `last_seen_at`+7일 슬라이딩, 갱신은 1시간에 한 번. 폐기 = 행 삭제가 아니라 `expires_at = now` | 토큰 원문이 DB·덤프에 없음, 만료 경계, 1시간 미만엔 `last_seen_at` 불변, B3 스키마 대조 통과 |
| S2-2 | `GET /api/me`(`GetMe`) — 쿠키 없음→익명 세션 발급, 있음→유지. 쿠키 이름 운영 `__Host-sid`·개발 `sid`, `HttpOnly`·`Secure`(운영)·`SameSite=Lax`·`Path=/`·`Max-Age=7d` | 인증 조회는 읽기 포트로 쓰기 표를 읽는 "인증 조회 예외"(F10 §2.3). 첫 `apps/api` 라우트라 라우트 조립·오류→HTTP 매핑이 처음 실사용된다 | 발급·유지·속성 일치, 만료 쿠키는 새 익명 세션 |
| S2-5 | 가드 체인 — Origin(쓰기만, 세션 조회 전)→Session→RateLimit(세션)→Schema→Authorization 순서 | 03 §7.1 순서도. `RateLimiter` 포트는 S1-8 의 메모리 어댑터(`MemoryRateLimiter`)를 쓴다 — Postgres `RateLimiter` 어댑터는 코드에 없다. 속도 제한 수치 확정은 S6-4 | 분기마다 시험: `403 origin_mismatch`·`401`·`429`·`400`·`403` |
| S2-3 | GitHub 로그인: `BeginGithubLogin`(state+PKCE S256, 서명된 임시 쿠키 10분)·`CompleteGithubLogin`(콜백 검증·세션 회전)·`HmacOAuthStateCodec`·`HttpGithubClient` + `Logout`(즉시 만료·쿠키 만료, `Idempotency-Key` 면제)·`UpdateProfile`(`DisplayNamePolicy`, `request_key` 멱등) | 외부 호출은 트랜잭션 밖. 로그인 시 새 세션 발급 + 이전 익명 세션 즉시 만료(세션 고정 방지), 익명 글 귀속은 하지 않는다. `github_id` UNIQUE 로 동시 첫 로그인 한 건. IP·이메일·GitHub 토큰 미저장 | 06 §3.2 콜백 분기 전부(GitHub 은 대역), 동시 첫 로그인, `returnTo` 오픈 리다이렉트 차단, `timingSafeEqual`(길이 다르면 예외라 먼저 해시) |
| S2-4 | `AdminPolicy`·`RequireAdmin` (`RequireLogin` 은 S2-3 이, `RequireAdmin` 은 S2-4 가 구현했다 — `allows` 는 `actor.isAdmin` 을 돌려주고, `SessionGuard` 가 `ADMIN_GITHUB_IDS` 로 만든 `AdminPolicy` 를 부른다) | 관리자 여부는 DB 에 저장하지 않고 `ADMIN_GITHUB_IDS`(숫자 ID)를 요청마다 판정 | 허용목록에 있으면 통과·없으면 403, 로그인 이름이 같아도 ID 가 다르면 거절 |
| S2-6 (C층·후순위) | `RevokeSessions` + `worker admin revoke-sessions`(`--all`\|`--user`\|`--session`, `--dry-run`, `--yes`), 감사 `admin.sessions_revoked` | S1-14 의 `AuditWriter` 를 처음 실제 usecase 에 연결(AC-020 의 "시험이 만든 표" 한계가 여기서 풀린다). private WS `4401` 은 ws-gateway 가 생기는 S4 에서 완결 | 폐기 후 기존 쿠키는 새 익명 세션, 롤백 시 감사 행 없음, 멱등 |

**결정(2026-11-28, 사용자 확정):** F10 의 **ID-07 로그아웃**(`POST /api/auth/logout`)과 **ID-08 표시 이름 변경**(`PUT /api/me/profile`, 로그인 전용·`Idempotency-Key`)은 배정된 행이 없던 계획 공백이었고, **S2-3 행에 포함**한다. 둘 다 `session`·`user_account`·`request_key` 만 만지고, 로그인만 있고 로그아웃이 없는 상태는 공개할 수 없으므로 A층에 속한다. ID-10(만료 세션 정리·익명화)은 S6-6 이 맡는다.

**순서와 완료 판정:** S2-1 → S2-2 → S2-5 → S2-3(로그아웃·프로필 포함) → S2-4 → (S2-6). 의존상 S2-5 가 S2-3 보다 먼저인 것은 로그인 콜백도 가드 체인을 지나기 때문이다. S2 완료 = 위 시험 통과 + `identity` 관련 AC 행(AC-022 는 S2-6 까지) 추적표 갱신 + 새 편차 로그 기록 + CI 12잡 통과. 방문자가 볼 수 있는 결과는 아직 없다(첫 화면 연결은 S5) — 눈에 보이는 첫 지점은 S3(글 작성 → outbox → 읽기 모델).

### S3 — 첫 수직 조각 (가장 중요)

**구현 현황(S3 완료, 서버)**: S3-1~S3-7 을 구현했다. 화면은 S5 몫이다. S6-4 가운데 글 작성의 속도 제한(세션·사이트 전체)·쓰기 잠금 검사·`worker admin write-lock` 명령은 함께 끝났고, 관리자 API(`POST /api/admin/write-lock`)와 수치 확정은 남아 있다. S6-6(보관 정리)은 DB 1GB 또는 방명록 화면 공개 뒤 30일 중 먼저 오는 때에 다음 작업으로 올린다([TD-23](../domains/tech-debt.md) 23-1).

| ID | 내용 | 의존 | 완료 기준 | 요구 |
|---|---|---|---|---|
| S3-1 | `guestbook` 도메인(`Entry`, `EntryBody`…)·값 객체 불변식 | S2 | 경계값(500/501자, 10/11줄, NFC) 단위 시험 | FR-020, FR-024 |
| S3-2 | `request_key`(멱등) + `PostEntry` 명령 + outbox 기록 한 트랜잭션 | S3-1 | **AC-002**: 중간 실패 시 글·outbox 둘 다 없음. 같은 키 재요청 = 같은 응답 | FR-020, AC-002, AC-033, FR-028 |
| S3-3 | `events` 디스패처: 선점(CAS)·임대·reaper·advisory 락 단일 활성 | S3-2, S0-4 | **AC-015**: N 워커 경쟁에서 한 건당 한 주체. 임대 만료 후 늦은 완료 거절 | FR-030, FR-033 |
| S3-4 | inbox 수신·선점·처리(`MessageRunner`), 재시도·`dead` | S3-3 | **AC-003**: 같은 이벤트 재전달해도 효과 1회 | FR-031, FR-032 |
| S3-5 | `GuestbookProjector` + `entry_view`(`last_seq` 검사) | S3-4 | **AC-017** 순서 역전·재전달 시 결과 동일 | FR-035 |
| S3-6 | `GET /api/entries` 커서 조회 (읽기 모델만) | S3-5 | 구조 시험: 조회 usecase 가 쓰기 포트를 주입받지 못함(타입/경계 규칙) | FR-035 |
| S3-7 | `trace_step` 기록(`written/outboxed/dispatched/received/processed`) | S3-4 | 한 글 작성에 대해 단계가 순서대로 남음 | FR-040 |

**S3 완료 = AC-001 의 서버 쪽 전부**(글 작성 → 이벤트 → 읽기 모델 → 목록 조회). 이 시점에 UI 없이 `curl`/통합 시험으로 흐름이 증명된다.

### S4 — 실시간
| ID | 내용 | 의존 | 완료 기준 | 요구 |
|---|---|---|---|---|
| S4-1 | `realtime-broadcaster`: `change_log` 기록 + `NOTIFY` | S3-5 | 채널 seq 연속·유일(채널 카운터 행), 이벤트 재전달에도 중복 행 없음 | FR-050 |
| S4-2 | ws-gateway 골격: **`/ws/public`**(Origin 검사, `hello`/`welcome`) | S4-1, S0-2 | 04 §7.1 시퀀스 통합 시험 | FR-050 |
| S4-3 | 재개: replay / snapshot 분기, `change_log` 보관 정리(realtime 이 등록하는 `RetentionRule`) | S4-2 | 건너뜀·이력 부족·처음 접속 3경로 시험 (**AC-008** 서버 쪽) | FR-051, AC-008 |
| S4-4 | 송신 큐·`4408`·`bye` 우아한 종료 | S4-2 | 느린 소비자 격리(다른 연결 무영향), SIGTERM→`bye`→`1001` | FR-051, ADR-014 |
| S4-5 | 공개 채널 변환(`ownerKey`·`userId` 제거) | S4-2 | **AC-009** 구조 시험: 공개 메시지 스키마에 식별자 필드 없음 | FR-041 |
| S4-6 | **`/ws/private`**: 세션 쿠키 필수(익명 포함), 세션 캐시, `PrivateRouter`, `flow.step` 전송(세션 소유자만), 세션당 연결 수 제한(`4409`), 회전 시 `4401` | S4-2, S3-7 | 타 세션이 받지 못함. 쿠키 없으면 업그레이드 401. 익명 세션도 자기 흐름 수신. 로그인 후 이전 세션 연결이 닫힘 | FR-040, AC-031 |
| S4-7 | `flow_counter` 주기 집계 + `flow.summary` | S3-7 | 개수만 노출, 식별자 없음 | FR-041 |
| S4-8 | **(2026-12-29 일부: `getOrLoad` 의 병합·시간 제한·합류 횟수만. 논리 만료·지터·세대 가드·`pf_cache_*` 노출·스냅샷 head 공유·`UpgradeAdmission`·반응 병합 창은 남음)** `SingleFlightCache` 유틸(`KeyValueCache.getOrLoad`: 병합·논리 만료·지터·세대 가드·시간 제한·`pf_cache_*`) + 스냅샷 head 공유(`PublicHub.lastRead` 기준, `caughtUp` 일 때만) + `UpgradeAdmission`(`WS_UPGRADE_RATE` 100/초 제안, 초과 HTTP 503) + 허브 단계 반응 병합 창 | S1-8, S4-3, S4-4 | **SG-1**(콜드 동시 300 → 원본 1, 병합 끈 변형이 실패), **SG-5**(같은 head 생성 1회·`head+1` 누락 0, 순서 뒤집은 변형이 실패), 초과 업그레이드 503 | ADR-049, design/18 §3.2·§5, AC-008 |

### S5 — 웹 UI
| ID | 내용 | 의존 | 완료 기준 | 요구 |
|---|---|---|---|---|
| S5-1 | Next 셸, `next-intl`(ko/en), 레이아웃, 다크/라이트, 디자인 토큰, **CSP(요청별 nonce, `proxy.ts`)** — **부분 구현(2026-12-18 최소판)**: 한국어 단일·테마 1종의 셸, 로그인·로그아웃 메뉴, 요청별 nonce CSP 만 있고 `next-intl`·다크/라이트·디자인 토큰·상태 라이브러리는 없다([TD-17](../domains/tech-debt.md) 17-4). 로컬 브라우저에서 CSP 위반 0 을 확인했고 운영 확인은 대기([런북](19-live-deploy-runbook.md) L4-4) | S0-3, S1 | 두 로케일 전환·유지, 누락 키 검사 통과, CSP 위반 없음(10 §2). **최소판은 이 판정 중 CSP 항목만 충족한다. (2026-12-28) 완료** — `next-intl` ko/en, 다크/라이트, 토큰을 넣었다(운영 확인 대기) | FR-004 |
| S5-2 | **(2026-12-28 일부: `/privacy` 와 쿠키 고지만)** 자기소개·아키텍처·저장소 링크/배지·**개인정보 안내(`/privacy`)** 페이지(정적) + **`content:check`**(사이트 변수 스키마, 릴리스는 `CONTENT_STRICT=1`) | S5-1 | 정적 빌드 산출, 콘텐츠 슬롯(12), 변수 비면 경고·릴리스에서 실패. 검색·공유 메타(robots·sitemap·OG)와 오류 화면(404·403·500·점검)은 S5-1·S5-2 에 포함해 만든다(design/14). robots·sitemap·아이콘은 proxy matcher 제외 목록에 넣고 HTTP 요청으로 확인한다(design/14 §1) | FR-001~003, FR-080, FR-120, FR-121, AC-037, AC-038 |
| S5-3 | **(2026-12-28 완료, WS 병합 제외. 낙관 임시 카드는 만들지 않았다)** 방명록 목록·작성 폼, 낙관적 갱신, 오류 표시 | S3-6, S5-1 | 작성→즉시 표시→WS 병합 시 중복 없음 | FR-020 |
| S5-4 | WS 클라이언트(`ConnectionManager`: public 즉시·private 은 세션 확인 후, 연결별 독립 재접속, `SeqTracker`, `StoreBridge`) | S4-3, S5-3 | 연결 끊김→복구 시 누락 없음(통합 E2E, **AC-008**) | FR-050, FR-051, AC-008 |
| S5-5 | 흐름 시각화(내 흐름 상세 + 익명 요약) | S4-6, S4-7, S5-4 | 작성 후 단계가 순서대로 애니메이션, 접근성 대체 텍스트 | FR-040, FR-041 |
| S5-6 | 접근성·반응형 점검 | S5-5 | axe 자동 검사 위반 0(AA), 키보드만으로 작성 가능 | AC-036 |

### S6 — 나머지 기능
| ID | 내용 | 의존 | 완료 기준 | 요구 |
|---|---|---|---|---|
| S6-1 | 반응 PUT/DELETE, 유일 키 중복 심판, **반응 카운터 열 `guestbook.reaction_count`**(행 변화 조건부 ±1, 같은 tx, 잠금 순서 글 행 → 반응 행 → 카운터 → outbox — HC-5), `reaction.changed(count)`(값 = 카운터), `my_reaction`, 대사 한 줄(`pf_projection_drift{projection="reaction_count"}`)·`worker repair reaction-count` | S3 | 같은 반응 동시 2회 → 1건. 총개수 덮어쓰기. **I-R1(카운터 = 행 수) L3 속성 시험**(무작위 추가·취소 순열), 조건 없는 증감 변형이 실패 | FR-021, ADR-049, design/18 §4.4, F11 §3.6 |
| S6-2 | 수정/삭제(로그인+본인), `version` 조건 갱신, 409 + 최신 뷰 | S2-3, S3 | **AC-005**, **AC-016**(동시 수정 한 건만), **AC-004**(익명 403) | FR-022, FR-034 |
| S6-9 | 감사 조회 `GET /api/admin/audit`·`worker audit:list`·보관 규칙(`auth` 7일·`admin`/`system` 90일), 감사 호출을 ID-06·07, GB-07~10·27, CLI 에 연결 | S6-3, S1-14 | 비관리자 403·키셋 조회·보관 경계 시험, 각 행위가 같은 tx 에서 기록됨 | ADR-027, EV-15, AC-029, AC-020, FR-090, FR-091, FR-093 |
| S6-10 | 보관 정지: `worker retention:pause\|resume`, `status/retention/pause.json`, `RetentionRunner`·`PurgeExpiredSessions`·`archive-logs.sh` 의 정지 준수, 24시간 자동 해제, 경보 `RetentionPaused` | S6-6, S8-7 | 정지 중 삭제 없음, TTL 후 자동 해제, 감사 `retention_paused` | ADR-028, EV-16, AC-026, FR-038 |
| S6-8 | 신고 메모 암호화 저장 + `GetReportNote`(관리자) + `rotate-field-keys` CLI | S6-3, S1-12 | 덤프·로그·이벤트에 평문 부재, 회전 후 모든 행이 새 키로 복호화 | ADR-026, AC-018, AC-034, FR-025, FR-026, FR-101 |
| S6-3 | 신고·관리자 숨김/해제·`report_queue`·조치 이력 | S2-4, S3 | **AC-006**: 숨김 즉시 공개 목록에서 제외, 이력 남음 | FR-023 |
| S6-4 | 속도 제한(세션) + nginx `limit_req` 설정 + **쓰기 잠금**(`SetWriteLock`·`WriteLockPolicy`, `POST /api/admin/write-lock`, `worker admin write-lock on\|off`). **순서 조건:** 앱에는 본문 크기 상한이 없고 nginx `client_max_body_size 16k` 가 유일한 상한이며, nginx IP 제한과 함께 S2-3 의 쓰기 라우트가 외부에 열리기 전에 있어야 한다. 속도 제한 규칙을 바꿀 때 창 구성이 달라지면 규칙 `name` 도 바꾼다(버킷은 키와 인자 위치로 식별) | S2-5, S0-6 | **AC-007**: 초과 시 429 + `Retry-After`. 잠금 중 쓰기는 503 `write_locked` + `Retry-After`, 읽기·WS 정상 | FR-024, ADR-008, AC-019, FR-027 |
| S6-5 | 읽기 모델 재구성(`rebuild`, 그림자 교체) | S3-5 | **AC-017**: 재구성 중 쓰기가 들어와도 최종 결과가 정본과 일치 | ADR-023, FR-036 |
| S6-6 | 보관 정리(모듈별 `RetentionRule` 등록: 세션·이벤트·`request_key`·`change_log`·`dead`)·익명화(`AnonymizeSessionData`) | S3 | **AC-011**: 7일 경과 데이터 삭제, 글 보존, 작성자 링크 익명화 | FR-080, FR-080, FR-093 |
| S6-7 | `dead` 재투입 CLI(`worker dead-requeue`) | S3-4 | `dead → new` 전이, 시도 횟수 초기화, 사유 기록 | ADR-023, AC-030, FR-037 |
| S6-11 | `GET /api/entries` 공개 첫 페이지 L1 병합(보존 0초) + 1단계 이상 보존(soft 2s/hard 30s 제안)·`stale-if-error`, 개인 필드는 보조 질의로 분리 유지, **선행: DB 읽기가 `signal` 이나 시간 제한을 받고, 읽기가 성공한 뒤에는 `signal` 이 중단되지 않게 고친다([TD-25](../domains/tech-debt.md) 25-2·25-3)**, (선택) 프로젝터 `pg_notify('pf_cache')` 세대 무효화 + 재구독 시 전체 무효화, 기동 예열 | S4-8, S3-6, S6-1 | **SG-1·SG-2·SG-3**(세대 가드 끈 변형이 옛 값을 저장), 공개 키에 개인 필드 없음(AC-009 구조 시험 확장) | ADR-049, design/18 §3·§4, AC-013 |
| S6-12 | 과부하 사다리 0~3(`OVERLOAD_MODE=shadow` 기본 — HC-1) + 한 풀 위 클래스 C0~C5 허용량(HC-10, 풀 10: C1 예약 2·C2 ≤4·C3 ≤6, 제안) + 풀 획득 1s·대기열 상한 + 반응 글 단위 세마포어(동시 1) + `503 overloaded`(HC-2 확정) + 타임아웃 예산 정렬(`statement_timeout = min(5s, 남은 마감)`) + 차단기·재시도 예산 | S6-4, S6-1, S1-10 | **SG-6·SG-7·SG-8**(풀 2 교착 0), C0·C1 거절 0, 단계 전이가 `pf_admission_level` 에 보임. S6-4 완료 기준에 **IP 미확보 전역 키 값(design/18 §6.7) 확정**과 미확보 판정 시 앱 읽기 버킷 신설(HC-8) 추가 | ADR-049, design/18 §6, AC-013, AC-007 |
| S6-13 | **방문자 상한과 대기실**(FR-123, HC-12): `VISITOR_CAP`=50 슬롯(세션 단위, 유휴 TTL 90s·단절 유예 30s), FIFO 대기열(한도 200·최대 10분), 서명된 입장 표 + `GET /api/queue/status` 폴링(5초 ± 50%), 정적 대기실 페이지(≤ 10KB, ko/en, noindex), 한도 초과분만 `503 overloaded`, `VISITOR_CAP=0` 시험 구성, 지표 4종(`pf_visitor_*`) | S6-12, S6-4, S1-10 | **SG-10**(끈 변형 둘: 상한 끔 → 50 초과 입장, 선입선출 끔 → 순서 역전), 위조·재사용·만료 표 거절, 슬롯 ≤ 50 유지, 무응답 대기자 정리. 먼저 design/18 §6.8 의 미결 ①~⑤(게이트 위치·상태 저장·API 계약·정적 페이지 산출·하트비트)를 정한다 | FR-123, AC-040, ADR-049 HC-12, design/18 §6.8 |

### S7 — 관측
| ID | 내용 | 의존 | 완료 기준 | 요구 |
|---|---|---|---|---|
| S7-1 | 지표 노출(요청·지연·오류·outbox 적체·WS 연결 수·큐 길이) | S0-5, S4 | `/metrics` 에 명세 지표, 레이블에 식별자 없음 | FR-060 |
| S7-2 | Prometheus·Grafana 프로비저닝, 대시보드 JSON | S7-1 | compose 에서 대시보드가 자동 로드 | FR-060 |
| S7-3 | Public dashboards 임베드 | S7-2 | **G6**(Grafana 는 사이트와 다른 출처 — Funnel 8443, F17 §8.4, 출처 분리는 사용자 확정(2026-11-06)이며 이 토폴로지로 재실측 필요): 사이트에서 편집·탐색 UI 없이 보임(로컬 실측 통과: `GF_SECURITY_ALLOW_EMBEDDING=true`, iframe `sandbox="allow-scripts allow-same-origin"`, `frame-src` 에 Grafana 공개 출처 1개). **후퇴안 없음** — 실패하면 임베드를 포기하고 링크·스크린샷으로 대체(익명 Viewer 는 임의 PromQL 이 열려 부적합) | FR-061, AC-012 |
| S7-4 | 운영 지표 페이지(웹) | S7-3, S5 | 임베드 + 폴백 안내 | FR-061 |
| S7-5 | `StatusFileCollector`(OB-16)와 상태 파일 규약(`status/<job>/last_run.json`: job·started_at·finished_at·ok·detail·version·last_success_at, 원자적 rename) — 스크립트 3종이 같은 쓰기 헬퍼를 쓴다. 호스트 디스크(`host_health`)·DB 상태(`DbHealthCollector`) 지표와 경보 5종 추가(F17 §16.2.1) | S7-1, S1-11 | 파일 없음/오래됨/`ok=false` 를 구분해 `pf_ops_*` 노출, 깨진 파일은 `pf_collector_errors_total` | ADR-027, AC-025, FR-062 |
| S7-6 | Grafana 경보 규칙·Discord 연락처·정책 프로비저닝(OB-17), `rules/pf.yml` 식 정본과 `promtool test rules`, 경보 임계값 표(F17 §17) | S7-2, S7-5 | **G**(미검증 항목): 시험 알림 1건이 Discord 에 도착, `$__file{}` 시크릿 확장 확인, 개발 모드에서 규칙 미로드 · **실측 반영 확인**: 시크릿 파일/환경변수 누락 시 프로비저닝 전체 실패 동작 점검, 시험 알림은 새 API 경로(`/apis/notifications.alerting.grafana.app/v1beta1/…/receivers/{base64url 이름}/test`), 카운터 선초기화로 첫 건 유실 없음, 정본 규칙에 `\|` 이스케이프 없음 | ADR-027, AC-025, FR-063 |
| S7-7 | 몰림 대응 지표(`pf_cache_*`·`pf_admission_*`·`pf_shed_total`·`pf_pool_wait_seconds`·`pf_loop_lag_seconds`·`pf_breaker_*`)·레이블 `class` 허용목록 추가·경보 7종·대시보드 패널(열화 단계·클래스별 거절·스냅샷 공유율) + 1단계 이상 메트릭 iframe → 정적 안내(HC-11) | S7-6, S6-12, S4-8 | `promtool test rules` 통과, 레이블 규칙 시험 통과, 사다리 강제 주입 시 패널·경보가 반응 | ADR-049, design/18 §10, FR-060, FR-061 |

### S8 — 운영 경화
| ID | 내용 | 의존 | 완료 기준 | 요구 |
|---|---|---|---|---|
| S8-1 | 라이브 compose + nginx(realip·정규화·**정적 보안 헤더**; CSP 는 web 이 설정 — S5-1) + Tailscale Funnel 노출(호스트 `tailscaled`, 평문 로컬 포트로 프록시) + 쓰기 잠금 운영 런북(OB-13) — **부분 구현(2026-12-18 최소판)**: 운영 compose(`infra/compose/compose.live.yaml`)·nginx(`infra/nginx/`)·배포 런북은 있고 서버 기동·Funnel 노출은 실행되지 않았다(대기 — [런북](19-live-deploy-runbook.md) U5~U7). 쓰기 잠금 런북은 없다([TD-17](../domains/tech-debt.md) 17-11) | S0-1, S0-6 | 외부에서 HTTPS·WSS 동작, 주소 헤더 위조 무시 시험 · **호스트 확인**: 실제 `pf` 사용자로 아카이브/백업이 `PF_LOG_DIR`·`STATUS_DIR` 에 쓰기 가능, systemd 유닛 `ReadWritePaths` 절대 경로 치환 후 `systemd-analyze verify` 경고 0, docker 그룹 대안(소켓 프록시/journald/rootless) 중 결정 | AC-014 일부 |
| S8-2 | 정적 폴백 1단계(nginx, `build:fallback` 산출) | S5-2, S8-1 | 앱 컨테이너 중지 시 소개·아키텍처 페이지 제공, 데모 영역 '점검 중' | FR-070, **AC-010** |
| S8-3 | 별도 주소 정적 호스팅 + 수동 전환 대체 페이지·런북 | S8-2 | **G11**: 호스트 다운에도 별도 주소에서 정적 페이지 응답, 앱 주소 링크·복구 안내 포함, 카드 요건 확인(design/16). (G13 Worker 절체는 도메인 확보 시 후속, 보류) | FR-070, **FR-122**, **AC-039** |
| S8-4 | 백업(`pg_dump` → `age` 스트리밍 일/주, 제외 목록 방식·`tables.json` 분류 CI 검사, 시스템 디스크와 다른 물리 NVMe) + 마이그레이션 직전 백업 + 복구 시험(주간 자동 점검 포함) + 외부 보관 | S8-1 | **G12**: 빈 DB 복원 후 무결성 검사 통과, 절차 문서화 | ADR-023, AC-028, FR-081, FR-102 |
| S8-5 | k3d + Gateway API + Envoy Gateway 매니페스트 | S8-1 | **G8**: `/api`·`/ws`·`/` 라우팅, 롤링 배포 중 재접속 복구 (ADR-002 검증, AC-014 가 아님) | ADR-002 |
| S8-7 | 로그 아카이브(`archive-logs.sh`)·조회(`logq.sh`)·nginx 접근 로그 형식(`pf_json`, `$uri`·`rid`)·컨테이너 로깅 옵션(20m×10)·**systemd 유닛 3종**(`infra/systemd`: archive-logs 03:10, backup 03:30, pull-deploy 5분, `Persistent=true`)·`install-systemd.sh`·`PF_LOG_DIR`/`STATUS_DIR` 권한·`pf_log_*` 지표·경보 | S8-1 | 접근 로그에 쿼리·IP 부재, 7일 지난 아카이브 삭제, `rid`↔`req_id` 연결, 24시간 미성공 경보 | ADR-027, OB-15, AC-021, FR-092, FR-093 |
| S8-8 | 비밀 회전·사고 대응 리허설: design/13 §10 체크리스트 전 항목 실행(구 비밀 거부·새 비밀 동작·소요 시간 기록), 증거 보존 명령 실제 실행, 런북 수정 | S8-1, S7-6, S2-6, S6-10 | 체크리스트 9개 항목 통과, 막힌 단계는 13 에 반영 | ADR-028, AC-035, FR-111 |
| S8-6 | 이미지 빌드·GHCR·pull 배포 + 릴리스 게이트(`CONTENT_STRICT=1 content:check`) — **부분 구현(2026-12-18 최소판)**: `build.yml` 이 이미지 2종을 빌드·스모크·스캔하고 main 에서만 GHCR 에 푸시한다(첫 CI 실행 대기). 서버는 사람이 pull 하는 수동 배포이고 릴리스 게이트·자동 교체는 없다([TD-17](../domains/tech-debt.md) 17-2) | S1-6, S8-1 | 태그 푸시 → 호스트가 새 이미지로 교체(09), worker 는 `/healthz`·나머지는 `/readyz` 게이트 | — |

### S9 — 인수
| ID | 내용 | 완료 기준 |
|---|---|---|
| S9-1 | AC-001~038 전수 실행 | 매트릭스(08)의 모든 행이 초록 또는 사유 기록 |
| S9-2 | 성능(**AC-013**) | 동시 50 부하(호스트 쪽 생성), **합격 = 원점 p95(`$upstream_response_time`) ≤ 300ms**. 한국 클라이언트 Funnel 경유 종단 값·LCP 2.5s 는 출발지당 동시 연결 ≤ 30 으로 측정해 병기(목표는 tech-stack G14 ⑦ 제안값, 판정 제외 — ADR-051). 측정 환경·반복·결과를 기록 |
| S9-3 | 소크·재접속·롤링 | WS 장시간 안정, 배포 중 끊김 후 자동 복구 |
| S9-4 | 집 PC 단일 호스트(**AC-014**) | 집 PC(Compose, 백엔드+web)에서 AC-001·008·010 통과. Oracle 은 카드 없음으로 미추진(spec A-029) |
| S9-5 | 문서 정합 | ADR 상태·tech-stack 버전·README 로드맵 갱신 |
| S9-6 | 몰림·과부하 시험(design/18, 08 §9.1) | **SG-4·SG-9a·SG-9b** 를 호스트·Funnel 경유로 실행(SG-9b 는 300명 도착 중 상한 50·대기실이 제대로 작동하는지, 입장한 방문자의 합격선은 AC-013·G14 ⑦), 사다리 임계·히스테리시스를 측정으로 확정한 뒤 `OVERLOAD_MODE=enforce` 전환 여부를 기록(HC-1). 합격선은 AC-013·G14 ⑦ 인용 |

## 5. 의존 그래프 (핵심 경로)

```mermaid
flowchart TD
    G12["S0-1/2 G14·G2"] --> S11["S1 기반"]
    S11 --> S21["S2-1~2 세션"]
    S21 --> S31["S3-1~2 글 작성+outbox"]
    S31 --> S33["S3-3 디스패처"]
    S33 --> S34["S3-4 inbox"]
    S34 --> S35["S3-5 프로젝터"]
    S35 --> S36["S3-6 목록 조회"]
    S35 --> S41["S4-1 change_log"]
    S41 --> S42["S4-2 gateway"]
    S42 --> S43["S4-3 재개"]
    S43 --> S54["S5-4 WS 클라이언트"]
    S36 --> S53["S5-3 방명록 UI"]
    S53 --> S54
    S54 --> S55["S5-5 시각화"]
    S34 --> S37["S3-7 trace_step"]
    S37 --> S46["S4-6 flow.step"]
    S46 --> S55
    S55 --> S9["S9 인수"]
```

**임계 경로**: S0(G14·G2) → S1 → S3 전부 → S4 → S5-4/5. S6·S7 은 임계 경로 밖이라 일정에 여유가 있다.

## 6. 작업 한 건의 진행 절차

```mermaid
sequenceDiagram
    participant D as 개발자
    participant B as 브랜치
    participant T as 시험
    participant CI as CI
    participant M as main
    D->>B: feat/<id>-<요약> 분기
    D->>T: 완료 기준의 시험을 먼저 작성 (실패 확인)
    D->>B: 구현 (설계와 다르면 문서 먼저 수정 + 편차 로그 한 줄)
    B->>T: bun test (단위·통합)
    D->>B: 추적표 갱신 (AC 행의 시험·코드·상태)
    D->>B: 커밋 (한 작업 = 한 목적)
    B->>CI: PR → 린트·타입·경계·시험
    CI-->>D: 결과
    alt 실패
        D->>B: 수정
    else 통과
        D->>M: 병합
    end
```

## 7. 마일스톤 체크포인트

| 체크포인트 | 시점 | 확인 |
|---|---|---|
| **C0** | S0 종료 | S0-0 호스트 프로필 기록, G14·G2 통과(또는 대안 결정). ADR-022 갱신 |
| **C1** | S3 종료 | `curl` 로 글 작성 → 목록에 보임, 이벤트가 inbox 를 거쳐 처리됨, AC-001(서버)·002·003·015·017. 기반 AC: AC-020(감사 원자성)·022(세션 폐기)·023(쓰기는 트랜잭션)·024(컬럼 등급)·027(비밀 스캔)·032(라이선스)·033(멱등) |
| **C2** | S5 종료 | 브라우저에서 작성 → 실시간 반영 → 흐름 시각화. 연결 끊김 복구. AC-031(public/private 분리 연결). AC-036(접근성)·AC-037(검색·공유·오류 화면)·AC-038(개인정보 안내) |
| **C3** | S7 종료 | 지표 대시보드 임베드. **S1~S7 에서 다루는 AC**(AC-001~009·011~013·015~020·022~027·029~034·036~038) 초록. AC-010·014·021·028·035 는 S8 이후 |
| **C4** | S9 종료 | 인수 전체, 집 PC 단일 호스트(AC-014), 성능 기록. M1 완료 선언 |

### 7.1 층별 구현 순서 (A층 완성 시 먼저 공개, B·C층은 이어서 공개)

명세의 출시 층 라벨을 작업에 대응시킨 구현 순서 표다(A 먼저, 이어 B, 이어 C). 사용자 결정(2026-11-06, 2026-11-05 ‘A·B·C 모두 완료 후 한 번에’를 개정; 이유: 장기 비공개 위험(검토 지적))으로 **공개는 A층 완성 시 먼저 하고 B·C층은 이어서 공개**한다(spec A-030, ADR-013 개정). A층 공개 전에는 아래 ‘공개 게이트 선행 항목’을 마친다.

| 층 | 작업 | AC | 구현 순서 |
|---|---|---|---|
| **A 핵심 데모** | S0 · S1-1~S1-11 · S2-1~S2-5 · S3 · S4 · S5 · S6-1~S6-3 · S6-4(속도 제한) · S6-11(공개 첫 페이지 병합) · S7-1~S7-4 · S8-1 · S8-2 · S8-3 · S8-5 · S8-6 | AC-001~016 · AC-023 · AC-031~033 · AC-036~038 (AC-013 성능·AC-014 집 PC 단일 호스트 포함) | 1순위 (A층 공개 게이트 구성) |
| **B 운영 성숙도** | S1-12(암호화 포트) · S1-14 · S6-4(쓰기 잠금) · S6-5 · S6-6 · S6-7 · S6-8(신고 메모 암호화·열람) · S6-9 · S6-12(과부하 사다리) · S6-13(방문자 상한·대기실) · S8-4(백업·복구) · S8-7 | AC-017(읽기 모델 재구성) · AC-018~021 · AC-028(복구) · AC-029 · AC-030 · AC-040 | 2순위 (A층 공개 후 이어서 공개) |
| **C 후순위** | S1-13 · S1-15 · S2-6 · S6-10 · S7-5 · S7-6 · S8-8, 그리고 S6-8 의 키 회전 CLI(FR-101)·S8-4 의 백업 키 분리(FR-102) | AC-022·024·025·026·027·034·035 | 3순위 (A층 공개 후 이어서 공개 — 단 아래 선행 항목은 공개 전) |

B·C 층 AC 는 **M1 완료(C4) 전에 모두 충족**하되, 공개 시점은 층별로 나뉜다. S1-15(비밀 스캔)와 S1-13(컬럼 등급 검사)은 CI 기반이라 **일찍 넣는 편이 값싸다** — 층 라벨은 우선순위일 뿐 작업 순서를 강제하지 않는다.

**A층 공개 게이트 — 공개 게이트 선행 항목** (층 라벨은 C 그대로 두고 공개 시점 기준으로만 앞당긴다):
| 항목 | 층 | 공개 전에 필요한 범위 | AC |
|---|---|---|---|
| FR-110 비밀 스캔 (S1-15) | C | CI `secret-scan` + pre-commit, 공개 전 전체 이력 1회 스캔 | AC-027 |
| FR-111 사고 대응 절차 | C | 최소판: 연락처·1차 대응(비상 스위치·비밀 회전 순서·증거 보존) 문서. 분기별 리허설은 공개 후 | AC-035 일부 |
| FR-013 세션 일괄 폐기 | C | 전체 세션 폐기 수단 1개(수동 절차 허용) | AC-022 일부 |
| 장기 비공개 금지 해제 | — | 저장소·사이트 비공개 상태 해제 점검 | — |

> **M1 이후 참고 (사용자 결정 2026-11-06)**: Phase 4 의 간판은 ‘롤링 배포 중 소켓 무손실 + 단일 호스트 포화점(knee) 실측’이고 k3d 의 HPA·PDB 는 부가 증명이다(단일 호스트의 HPA 는 실제 용량 확장이 아니다). 과부하 사다리(design/18)는 설계를 유지하되 M1 구현은 single-flight·타임아웃 예산·`503 overloaded` 만이며 S6-12 의 나머지는 S9-6 측정으로 필요가 확인될 때 구현한다.

## 8. 위험과 대응

| 위험 | 신호 | 대응 |
|---|---|---|
| G2 실패(Bun WS) | 소크에서 메모리 증가, 4408 처리 지연 | WS 만 `Bun.serve` → 그래도 실패면 Go 교체(프로토콜은 그대로) |
| G14 실패(Funnel WS) | Funnel 경유 WS 끊김 | SSE/폴링 대체, 04 의 재개 규칙은 그대로 재사용 |
| Funnel 대역폭 한도(비공개)·베타 정책 변경 | G14 ③ 체감 측정에서 지연·끊김, 정책 공지 | 자산·페이로드 축소, 도메인 확보 시 노출 경로 재검토(ADR-003) |
| 클라이언트 IP 미확인 | G14 ④ 에서 IP 헤더 없음 | 속도 제한을 세션/계정 기준으로, `/api/me` 세션 발급에 전역 상한(제안) |
| 자동 절체 없음 | 중단 중 앱 주소 연결 오류 | README·프로필에 두 주소 병기, 업타임 알림, 런북(design/16 §4.1) |
| 범위 팽창 | S5 가 길어짐 | 시각화는 "내 흐름 상세"를 먼저, 익명 요약은 단순 막대로 |
| 동시성 시험의 비결정성 | 가끔 실패 | 대기 지점 주입·가짜 시계로 결정적으로(08) |
| 단독 개발의 검토 부재 | — | 단계 끝마다 `/check` 손코딩 리뷰 |

## 9. 미결

| 항목 | 결정 시점 |
|---|---|
| 일정(주 단위) 추정 — **초안 작성**(2026-11-14, 아래 9.1). 확정은 S1 완료 후 실측 속도로 보정 | S1 완료 후 |
| `spikes/` 코드의 보관 여부 — **보존으로 결정**(ADR-050, 사용자 결정 2026-11-06). 남은 것은 폴더 구성 | S0 시작 시 |
| ~~E2E 도구 선정~~ — Playwright 1.64.1 채택(tech-stack §11.1, Bun 동작 확인). S5 에서는 시나리오 설계만 한다 | 해소 |

### 9.1 일정 초안 (2026-11-14, 사용자 수정 대상)

**가정**: 1인 개발, 순서대로 진행(점선 병행은 쓰지 않는다), AI 파이프라인 사용. 범위는 §4 작업 수(S1 18 · S2 6 · S3 7 · S4 8 · S5 6 · S6 13 · S7 7 · S8 8 · S9 6)와 위험도로 어림한 값이며 **실측 근거는 없다**. S1 에서 첫 실측 속도를 얻어 보정한다.

| 단계 | 초안(주) | 근거 |
|---|---|---|
| S1 기반 골격 | 2~3 | 작업 18건, 이후 전 단계의 전제 |
| S2 identity | 1~2 | 익명 세션 · GitHub OAuth 직접 구현 |
| S3 첫 수직 조각 | 2~3 | outbox·읽기 모델을 처음 관통(가장 중요) |
| S4 실시간 | 2~3 | change_log·ws-gateway·재접속, 소크는 운영 중 관찰 |
| S5 웹 UI | 2~3 | 셸·i18n·방명록·흐름 시각화 |
| S6 나머지 기능 | 2~3 | 작업 13건, 반응·수정/삭제·신고/숨김 |
| S7 관측 | 1~2 | 지표·Prometheus·Grafana 임베드 |
| S8 운영 경화 | 2~3 | 프록시·폴백·백업·k3d, **호스트 무결성 점검 선행** |
| S9 인수 | 1~2 | AC 전수·부하·단일 호스트 |
| **합계** | **15~24** | 호스트 점검·사용자 판단 대기 시간은 제외 |
