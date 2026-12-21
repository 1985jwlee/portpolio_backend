# 기술부채

이 저장소가 **알면서 미룬 것**의 정본. 무엇을 왜 미뤘고, 언제까지 누가 어떻게 닫는지를 항목마다 적는다.
**작업 계획을 세우기 전, `check-purity`·`arch` 를 건드리기 전, S1-6·S2-1 을 시작하기 전에** 펼친다.
첫 기록은 S1-5(경계 규칙) 런의 6단계 교육 문서 `## 기술부채` (옛 교육 문서 `s1-5-boundary-rules-20261116-1724.md` — 통합 후 git 이력에만 있다) 절에서 옮겨 정리했다. 상세한 코드 위치·시험 목록은 그 절이 원천이다. TD-7 은 S1-2(kernel) 런의 영향분석 인계(H-2~H-8)와 6단계 교육 문서 `## 한계와 확인하지 못한 것` (옛 교육 문서 `s1-2-kernel-20261117-1532.md` — 통합 후 git 이력에만 있다)에서 옮겨 정리했다.

## 기록 규칙

- **항목을 지우지 않는다.** 닫을 때는 아래 [닫힌 항목](#닫힌-항목) 표로 옮기고 **상태·날짜·닫은 커밋**을 적는다. 번호(TD-n)는 재사용하지 않는다.
- 새 항목은 **무엇 / 왜 지금 안 했나 / 언제까지 / 누가 / 닫는 방법 / 완료 판정** 여섯 칸을 채운다. **누가** 는 `docs/design/11-implementation-plan.md` 의 작업 ID 이고, 행이 없으면 "미배정" 이다 — 임의 ID 를 만들지 않는다.
- 수치는 [ADR-050](../adr/ADR-050-evidence-rule.md) 을 따른다. 스크립트·원시 결과가 저장소에 없는 수치는 **"이번 런 실측(근거: gitignore 된 `.pipeline-dev/` 산출물, 저장소에 없음)"** 으로 한계를 표기했고, 재지 않은 것은 **미측정** 으로 썼다.

## 한눈표

| ID | 한 줄 요약 | 담당 작업 | 기한 | 상태 | 가장 큰 위험 |
|---|---|---|---|---|---|
| **TD-1** (P1) | `check-purity` 를 정규식에서 swc AST 로 교체 (사용자 결정 (A)) | **S1-5b** (가칭 — 이름 확정은 사용자 몫, `11` 에 행 추가) | **S2-1 이전** | **닫힘 2026-11-17** | Drizzle `` sql<number>`…` `` 등이 규칙을 그대로 피해 첫 제품 모듈에서 조용히 통과 |
| TD-2 | 영향분석이 찾은 문서·주석 어긋남 D-1~D-4 | S1-5b (TD-1 과 같은 작업) | TD-1 의 재계획과 함께 | **닫힘 2026-11-17** | D-1·D-2 가 근거 없는 "실측"·"확정" 문구로 남아 다시 열 이유를 지움 |
| TD-3 | 리뷰 r4 잔여 m-1~m-3 | S1-5b (TD-1 과 같은 작업) | m-2 는 S2-1 이전, m-3 는 Biome 올리기 전 | **닫힘 2026-11-17** (소멸) | Biome 를 올려도 깨지는 가드가 없다 |
| TD-4 | S1-6 이 넘겨받는 CI 사실 H-1~H-6 | **S1-6** | S1-6 계획의 입력으로 | **닫힘 2026-11-28 — CI 실증(PR #2·#3)** | CI 에서 의도적 위반 PR 이 `arch` 를 빨강으로 만들지 못함 (H-4) |
| TD-5 | `bun test` 가 `.env` 를 자동으로 읽음 | S1-3 | `.env` 값에 기대는 첫 시험 전 | **닫힘 2026-11-18** | 문서에는 없고 KB 에만 있는 사실 |
| TD-6 | 계획이 이미 이월한 범위 (B3·B14 등 — B3 어댑터 스키마 대조는 2026-12-01 닫힘) | S2-1·S1-18·첫 제품 패키지 | 각 담당 작업 | 담당이 문서에 있음 | `port-kinds.json` 형식이 실제 모듈 없이 정해져 바뀔 수 있음 |
| **TD-7** | S1-2(kernel) 가 남긴 것 — 실구현체 미배정(7-1), 직렬화·표 한계, 문서 대조 자동화 없음 | 항목마다 다름 (S1-6·S1-18·S2-1·CM-03·**미배정 1건**; 7-3 은 S1-3, 7-2·7-11 은 2026-11-18, 7-1 과 7-5 의 S1-11 몫은 2026-11-26 에 닫힘) | 각 담당 작업 시작 전 | 열림 | 추출 게이트(S1-18)가 판별을 `kind` 위에 세우면 운영에서 모든 도메인 오류가 500 으로 나감 (7-5 의 계약 DTO 몫) |
| **TD-8** | S1-4(`packages/db`) 가 남긴 것 — UoW 지표 노출(8-11 — 느린 tx 로그·`TxOptions.name`·계측 호출 경로·연결 오류 분류는 2026-12-01 닫힘), `assertUpToDate`, 풀 통계·종료 기한, drizzle-kit 저널 형식 ↔ Biome 충돌, 잠금 대기 상한, 관리 역할 폐기 시 권한 잔존, 관리 역할 선행 조건(8-8)·로컬 `.env` 키 불일치(8-9)·오류 `cause` 의 바인드 파라미터(8-10 — 2026-12-01 닫힘) | 항목마다 다름 (8-3·8-9 는 2026-11-26 S1-7 에서 닫힘, 8-8 은 배선됨 — 사람 확인 대기, 8-5 는 S2-1, **나머지 미배정**) | 각 담당 작업 시작 전 | 열림 | UoW 지표가 `/metrics` 로 나가지 않아 재시도 횟수·tx 시간 분포가 운영에서 보이지 않음 (8-11) |
| **TD-9** | S1-8(`PostgresEventTransport`)이 남긴 것 — 통합 시험의 inbox 표가 시험 전용 DDL 이라 실제 inbox 와 어긋날 수 있음 | **S3-4** | S3-4 가 inbox 마이그레이션을 만들 때 | 열림 | 실제 inbox 의 열·제약이 바뀌어도 이 시험은 그대로 초록이라 전달 어댑터와 실제 표의 계약이 검증되지 않음 |
| **TD-10** | (2026-12-12 갱신: 10-1·10-7·10-8 닫힘, 10-9 의 대상에 프로필 응답 추가) (2026-12-09 갱신: 10-4 닫힘, 10-5 의 S2-2 몫 닫힘, 10-9 는 S3 로 좁힘) S2 identity 스켈레톤이 다음 행에 넘기는 것 — HMAC 코덱의 B11-write 충돌, 설정 오류 승격, `bigint` 표현, gateway 권한, 멱등 장치·쿠키 이름·`Me.writeLocked` 출처 (10-2 번복·10-6 과 10-1·10-4·10-11 의 S2-1 몫은 2026-12-01, 10-3·10-10·10-12·10-13·10-14 는 2026-12-07 닫힘) | S2-2~S2-6(항목마다) | 각 담당 행 착수 전 | 열림 | gateway 가 세션을 처음 해석하는 행에서 `user_account` 권한 부족으로 실패한다 (10-11) |
| **TD-11** | `@pf/protocol` 의 format 검증기가 서버 프로세스에 등록되지 않는다(DV-047) — 서버가 protocol 을 런타임 임포트하는 첫 행에서 서버 측 거절을 확인해야 한다 (11-1 은 2026-12-11 S2-5 에서 닫힘, 11-2 는 열림) | 11-2 는 미배정(오프셋 시각을 받는 라우트를 만드는 행) | 그 행 착수 전 | 열림 | 서버가 `@pf/protocol` 을 런타임 임포트하지 않으면 Elysia 의 느슨한 `date-time`(오프셋·공백 표기 허용)이 계약 대신 쓰인다 |
| **TD-12** | 기술부채 정리 런(2026-12-07)이 남긴 잔여 — 통합 시험의 `--randomize` 순서 의존, 스파이크 SQL 추출기의 알려진 한계, `db:generate` 배선 없음, Windows 미검증, 호스트 도구 부재(gitleaks·pg_dump), `jsonbObject` 값 형식, 스켈레톤 `biome-ignore` | 항목마다 다름(S2-2~S2-6·S3·**미배정 다수**) | 각 담당 작업 시작 전 | 열림 | 마이그레이션이 늘어나는 S3 에서 스파이크의 `jsonb` 열 대조가 `DO $$…$$` 같은 마스킹 영역 안의 DDL 을 조용히 놓쳐 거짓 초록이 된다 (12-2) |
| **TD-13** | `Actor.canEdit`·`AdminPolicy`(`fix/actor-can-edit-ownership`)가 남긴 것 — 관리자 본인 글 수정 불가 규칙과 설계 문서의 불일치(13-1), 판정 분산·필드 중복(13-3·13-4), 시험 빈칸(13-8 ②) | S2-4(`AdminPolicy`·`RequireAdmin`)·S2-2·**미배정 다수** (`canEdit` 는 11 plan 에 담당 행 없음 — 10-14 와 같다) | `canEdit` 호출부(`EntryPolicy`·응답 `canEdit`)를 만드는 행 착수 전 | 열림 | 설계 문서는 관리자 본인 글에서 `canEdit=true` 인데 코드·시험은 `false` 라, 구현 쪽이 문서를 따라 짜면 `isMine=true` 인데 `canEdit=false` 인 응답이 나온다 (13-1) |
| **TD-14** | S2-2(`GET /api/me`)가 남긴 🟢 잔여 — 스위트 C5 정착(14-1), `__Secure-` 접두 검사(14-2), 빨강 증명 없는 시험(14-3), 운영 역할 L3 시험(14-4), 떠 있는 갱신 상한(14-5), 통합 가드의 사이클 매니페스트 밖 위치(14-6) | 항목마다 다름(**미배정**) | 각 항목의 착수 조건 | 열림 | 쓰기 지연이 길어질 때 세션 갱신 tx 가 요청률만큼 쌓여 요청 tx 와 풀을 다툴 수 있다 (14-5, 추측) |
| **TD-15** | S2-3 결함 수정 런이 남긴 잔여 — 오리진 검사가 스킴 없는 설정값끼리 통과시킴(15-1 🟡)·주석·메시지 근거(15-2), 시험 표본·단언 정리(15-3~15-6), `GithubClient` 포트 주석의 호출자 계약(15-7), pg_dump 불가 선언 좁히기(15-8) | 항목마다 다름(**미배정**) | 각 항목의 착수 조건 | 열림 (2026-12-21: 15-1~15-7 반영·미커밋, 15-8 미착수 — 15-8 은 pg_dump 시험을 이번 호스트에서 돌리지 않았다) | 스킴이 빠진 `PUBLIC_ORIGIN`·`GITHUB_REDIRECT_URI` 두 값이 모두 오리진 `"null"` 이라 다른 주소여도 기동 검사를 통과한다 (15-1) |

---

## TD-1 (P1) — `check-purity` 를 swc AST 로 교체

> **닫힘 (2026-11-17, S1-5b 가칭)** — 완료 판정 (a)~(e) 충족, 상세는 [닫힌 항목](#닫힌-항목)·[`deviation-log.md`](../deviation-log.md) DV-008. 아래는 닫기 전 기록이며 지우지 않는다.

**가장 중요한 항목이다.** 사용자가 S1-5 런의 체크포인트 C 에서 방향을 **(A) check-purity 내부를 swc AST 로 바꾼다** 로 확정했고, 같은 체크포인트에서 "6단계로 넘어가면서 기술부채 항목으로 자세하게 작성한다" 를 골라 이번 런에서는 구현하지 않았다(계획 재수정·코드 재조정 없음).

| 칸 | 내용 |
|---|---|
| **무엇** | `scripts/check-purity.ts` 의 판정 엔진(규칙 4개의 정규식 11개)을 `@swc/core`(이미 devDependency 1.16.22)의 `parseSync` AST 순회로 바꾼다. 5단계가 AST 로 구조가 드러남을 실측한 표기는 여섯이다 — `process⏎.env`, `crypto?.randomUUID()`, `` sql<number>`…` ``, `new globalThis.Date`, `Date /* c */ .now()`, `db.execute<Row>(…)`. |
| **왜 지금 안 했나** | 5단계가 계획 결정 9 를 반증했으나 사용자가 방향만 (A) 로 확정하고 재계획·재작성을 요청하지 않았다. 이 런의 완료 기준(Q2 (A): 로컬 `arch` 가 위반 샘플에서 실패)은 이미 충족됐다. (A) 가 기존 시험 71개와 B11-write 를 다 감당하는지는 표기 몇 개만 탐침했고 **미측정**이다. |
| **언제까지** | **S2-1 이전.** S2-1 은 첫 제품 모듈이라 이 검사가 처음 실제 코드를 만난다. [ADR-025](../adr/ADR-025-query-layer.md) 가 `check-purity` 에 "`raw/` 밖 `sql` 템플릿 검출" 을 맡겼는데 Drizzle 의 타입 지정 형태 `` sql<number>`…` `` 가 그것을 피한다. 지금은 실저장소 purity 대상이 0개라 교체 중 흔들릴 실코드가 없다. |
| **누가** | **미배정.** `docs/design/11-implementation-plan.md` 에 행이 없다. 사용자가 새 행(가칭 `S1-5b`)을 더하거나 S1-6 앞에 끼울지 정한다. 파이프라인으로 돌리면 2단계(계획)부터 시작한다. |
| **닫는 방법** | ① **탐침 먼저**: 시그니처(`scanPurity(path, text): ArchViolation[]`)·`PURITY_RULE_IDS`·위반 모양 `{rule, from, line}` 을 그대로 두고 AST 구현 골격에 기존 시험 71개를 돌려 몇 개가 빨강인지 센다. ② 빨강을 세 부류로 가른다(아래). ③ 규칙별로 AST 판정을 채운다. ④ 문서(`01-repository-structure.md` §5 의 B2·B9·B11 칸·"검사하지 않는 것" ⑤·221행·476행, DV-008, 계획 결정 9·가정 A-6·원장 D10)를 다시 쓴다. 호출부는 `arch.ts:272` 하나라 불변이다. |
| **완료 판정** | (a) `bun test` 전체 초록이고 기대를 뒤집은 시험의 목록이 DV-008 에 적혀 있다. (b) m-2 표기 6종(`sql<number>`·`.execute<Row>(`·`.execute?.(`·`crypto?.`·`performance?.`·괄호 없는 `new globalThis.Date`)이 새 양성 시험으로 있고 **고치기 전 코드에서 빨강**이다(회귀 가드 규약). (c) `bun run check`·`bun run arch` 종료 0. (d) `rg "표현할 수 없다" docs/design/01-repository-structure.md` 가 0건. (e) `check-purity.ts` 에 위반 판정용 `patterns` 가 없다. |

### 지금 정규식이 남기는 우회

- 포매터 밖 표기: `` sql<number>`…` ``, `.execute<Row>(`, `.execute?.(`, `crypto?.`, `performance?.`, 괄호 없는 `new globalThis.Date`.
- 토큰 사이 주석(`new Date(/* now */)`), 구조분해 안 문자열·주석의 짝 안 맞는 중괄호, 중괄호 네 겹 이상, 따옴표·계산식 키, 타입 주석(`check-purity.test.ts:119`·`:752-770` 이 고정).
- 엔진 한도: 구조분해 하나가 약 350KB 를 넘으면 조용한 미탐(`check-purity.ts:49`).
- 결합: 정확성이 Biome 2.6.8 출력에 묶여 있고 올릴 때 깨지는 가드가 없다.
- **AST 로도 안 사라지는 것**: 이름공간·기본 임포트의 `b.env`, 별칭 `const p = process`, `require("bun")`. 스코프·데이터 흐름 추적 없이는 구조만으로 못 잡는다. (A) 가 이것까지 닫는다고 쓰지 않는다.

### 기존 시험 71개를 수용 기준으로 쓰는 법

- **가. 미탐을 단언하던 시험은 빨강이 되는 것이 개선이다.** `:119`(주석·타입 주석·따옴표 키)·`:753`(토큰 사이 주석)·`:762`(짝 안 맞는 중괄호·네 겹)와 오탐을 단언하는 `:133-137`(`job.process?.()`)이 해당한다. 기대를 뒤집고 01 §5 의 한계 문장을 지운다.
- **나. 의미가 바뀌는 것 — 주석·문자열.** 지금 규칙은 주석·문자열 안도 위반으로 센다(`check-purity.ts:13`, 계획 가정 A-6). AST 는 주석·문자열 속 `process.env` 를 코드로 보지 않는다. 설명 주석의 `process.env` 오탐이 사라지는 것이 이점이다. 위험은 "문자열 속 표기" 를 위반으로 기대하던 시험이 있는지인데, 큰따옴표·백틱 문자열 안에서 `//`·`/*` 를 포함한 작성자 입력은 위 네 줄뿐임을 grep 으로 확인했다(**작은따옴표 입력은 전수 확인 못 함**). 쓰기 `execute` 의 문자열 인자는 AST 에서 StringLiteral 노드로 본다.
- **다. 진짜 회귀.** 가·나 어디에도 속하지 않는 빨강은 구현 결함이다.
- **줄 번호와 오프셋 단위**: swc 위치를 줄 번호로 바꾸는 방법과, 한글 주석이 섞인 파일에서 오프셋이 UTF-16 인지 바이트인지는 **확인하지 못했다.** 탐침 항목에 넣는다. 시험은 "매치가 시작한 줄" 로 보고하고 한 줄 같은 규칙은 한 건이다.

### 규모 시험 3개와 Biome 출력 고정 시험 33개의 운명 (제안 — 결정은 사용자)

- **규모 3개(`:802-826`)**: 이차 복잡도를 막는 시험이다. AST 에서는 이유가 약해진다. 삭제하거나 대형 입력 1개짜리 smoke 로 줄인다. 삭제하면 L3 시험이 L2 파일에서 빠져 TD-2 의 D-3 과 TD-4 의 H-3 이 함께 사라진다.
- **Biome 33개(`:325-713`)**: AST 는 줄바꿈과 무관하게 같은 노드를 보므로 "포매터 결합을 지킨다" 는 목적이 사라진다. 비용이 0 이라 **회귀 입력**으로 남기고 묶음 이름을 "Biome 2.6.8 고정" 에서 바꾸는 쪽을 권한다. 이 33개가 AST 에서 통과하는지가 수용 기준의 일부다.
- 열거 생성기(TD-3 의 m-3)는 AST 로 가면 반입할 이유가 없어진다.

### 대안과 장단

| 안 | 장점 | 단점·미측정 |
|---|---|---|
| **(A) swc AST (선택됨)** | `arch` 구조·Q2(A) 유지. 포매터 결합·엔진 한도·⑤ 가 구조적으로 사라진다. m-1~m-3 도 함께 소멸. 도구는 이미 설치돼 있다 | 주석·문자열 의미가 바뀐다. 별칭·`require` 는 여전히 못 잡는다. 71개를 다 감당하는지 **미측정** |
| (B) Biome GritQL + `noProcessEnv` | 포매터와 같은 파서라 결합이 0. 5단계 실측: GritQL 이 `Date⏎.now()`·`Date /* c */ .now()` 를 잡고 `overrides[].plugins` 로 `domain/` 만 걸 수 있음. `noProcessEnv` 가 `process⏎.env`·`globalThis.process.env`·`process["env"]` 를 잡음 | 위반이 `lint`/`check` 로 들어가 Q2(A)·Q4(A) 의 "arch 는 check 에 편입 안 함" 과 부딪힌다 — 재결정 필요. 비공허성 가드와 T1 위반 집합을 Biome 출력 기준으로 옮겨야 한다. 구조분해(`{ env } = process`)는 `noProcessEnv` 가 못 잡아 보조 패턴 필요. `.insert(` 를 Grit 로 옮기는 비용·플러그인 문법의 Biome 버전 안정성은 **미측정** |
| (C) 정규식 유지(최소안) | 코드 변경 없음, 사용자 결정과 충돌 없음. m-2 는 정규식 3곳+시험 6개로 닫힌다(리뷰 r4 추정, 정규식은 미검증 제안) | 구조적 미탐이 남고 네 사이클 연속 우회가 났다. Biome 올림 가드가 필요하다. 사용자가 (A) 를 골랐으므로 (A) 전의 임시 안전판으로만 의미가 있다 |

어느 안이든 D-2(01 의 "확정" 문구) 정정은 필요하다.

**근거**: 교육 문서 TD-1 (옛 교육 문서 `s1-5-boundary-rules-20261116-1724.md` — 통합 후 git 이력에만 있다) · 사용자 결정은 S1-5 런 `ANSWERS.md` 의 체크포인트 C(gitignore 대상 `.pipeline-dev/` 에만 있음, 저장소에 없음) · 편차 DV-008 은 [`../deviation-log.md`](../deviation-log.md).

---

## TD-2 — 영향분석이 찾은 문서·주석 어긋남 D-1~D-4

> **닫힘 (2026-11-17, S1-5b 가칭)** — D-1(a)·D-2·D-4 는 문구를 고쳤고 D-3 은 규모 시험 삭제로 소멸했다. 아래는 닫기 전 기록이며 지우지 않는다.

| 칸 | 내용 |
|---|---|
| **왜 지금 안 했나** | 사용자가 코드·문서 재조정 없이 6단계를 골랐다. |
| **언제까지** | TD-1 의 재계획 사이클과 함께. D-2 는 어느 안이든 필수. D-3 은 S1-6 계획이 TD-4 의 H-3 과 함께 정해도 된다. |
| **누가** | TD-1 과 같은 **미배정** 작업. |

| # | 위치 | 어긋난 것 | 닫는 방법 | 완료 판정 |
|---|---|---|---|---|
| D-1 | [`tech-stack.md`](tech-stack.md) 105행 "ADR-050 의 실측 표기", DV-003 | ADR-050 은 실측을 "스크립트 + 원시 결과 + 호스트 사양 + 커밋 해시가 커밋된 것" 으로 정의한다(`ADR-050-evidence-rule.md:17`). "1단계 재현" 은 gitignore 대상 `.pipeline-dev/` 에만 있다. T8 이 가용성 단언으로 바뀌며 증거 사슬이 끊겼다 | (a, 현실적) 수치를 `참고값(재현 불가)` 로 낮추고 근거를 "`depcruise --info` 의 지원 범위 + T8" 로 다시 적는다. (b) 재현 스크립트를 `spikes/` 규약(ADR-050 27행)으로 커밋. DV-003 은 지우지 않는 규칙이라 DV-008 에서 참조 정정 | 105행에 "ADR-050 의 실측 표기" 가 없고 근거가 커밋된 파일을 가리킨다 |
| D-2 | `docs/design/01-repository-structure.md:221`·`:476` | "Biome 로는 표현할 수 없다"·"확인(S1-5): 표현할 수 없다 → `check-purity.ts` 로 확정". 확인한 것은 `noRestrictedGlobals` 하나뿐이다. 원래 "미확인" 이던 항목을 '확정' 으로 닫아 다시 열 이유를 지웠다 | "내장 규칙으로는 속성 단위 금지가 없다(`noRestrictedGlobals` 확인). GritQL·`noProcessEnv` 는 S1-5 에서 평가하지 않았다" 로 낮추고 메커니즘은 TD-1 이 정한다 | 두 줄에 "표현할 수 없다"·"확정" 이 없다 |
| D-3 | `docs/design/08-test-strategy.md:44` | 등급 칸이 L2·L2(조건부)뿐인데 규모 시험 3개(`check-purity.test.ts:804` 이하)는 실시계를 읽는다. 같은 문서 10행 원칙상 L3 | 행에 "규모 시험 3개는 실시간 시계 → L3" 를 덧붙인다. **TD-1 이 규모 시험을 지우면 소멸하므로 TD-1 결정 뒤에 한다** (→ 2026-11-17 S1-5b 가 규모 시험 3개를 삭제해 소멸) | 44행이 실제 시험 등급과 맞거나 규모 시험이 없다 |
| D-4 | `.dependency-cruiser.cjs:6-8` | 주석이 "기본 파서가 .ts 를 한 건도 못 읽는다 … 카나리가 잰다" 로 적혀 있다. 실측은 `@swc/core` 가 있으면 어느 parser 값이든 같은 결과이고 카나리는 가용성을 잰다 | "`@swc/core` 가 있어야 `.ts` 를 읽는다(없으면 0건). `parser` 고정은 typescript 트랜스파일러가 되살아날 때 파서가 조용히 바뀌지 않게 하려는 것" 으로 | 주석이 DV-003·T8 과 같은 말을 한다 |

**근거**: 교육 문서 TD-2 (옛 교육 문서 `s1-5-boundary-rules-20261116-1724.md` — 통합 후 git 이력에만 있다) · 5단계 영향분석 산출물(gitignore, 저장소에 없음).

---

## TD-3 — 리뷰 r4 잔여 m-1~m-3

> **닫힘 (2026-11-17, S1-5b 가칭) — 소멸 확인** — TD-1 (A) 로 m-1(구조분해 엔진 한도)·m-2(6종 양성 시험)·m-3(열거 생성기 불필요) 가 모두 사라졌다. 아래는 닫기 전 기록이며 지우지 않는다.

| 칸 | 내용 |
|---|---|
| **왜 지금 안 했나** | 리뷰 r4 가 통과 가능 판정을 냈고 사용자가 체크포인트 B 에서 "그대로 진행" 을 골랐다(잔여 m-1·m-2·m-3 은 닫지 않고 기록). |
| **누가** | TD-1 과 같은 **미배정** 작업. 없으면 01 §5 를 다음에 고치는 사람. |

| # | 무엇 | 언제까지 | 닫는 방법 | 완료 판정 |
|---|---|---|---|---|
| m-1 | 구조분해 갈래의 엔진 한도(약 350KB 초과 시 조용한 미탐)가 코드 주석(`check-purity.ts:49`)에만 있고 01 §5 B9 칸에 없다 | 01 §5 를 다음에 고칠 때. **TD-1 이 B9 칸을 다시 쓰면 소멸** | 문서 한 구절 | 01 §5 B9 칸에 한도 문장이 있거나, AST 기준으로 칸이 다시 쓰여 구조분해 갈래 서술이 없다 |
| m-2 | 포매터 밖 표기 6종 미탐(TD-1). 첫 제품 모듈(S2-1)의 Drizzle 관례에서 `sql<number>` 가 얼마나 흔한지는 저장소 안에 근거가 없다(설계 문서에 `sql<` 0건) | **S2-1 이전** | (A) 면 TD-1 로 소멸. (C) 면 정규식 3곳 + 시험 6개(리뷰 r4 추정, 정규식은 미검증 제안) | 6종 각각 양성 시험이 있고 고치기 전 빨강 |
| m-3 | 열거 생성기(스크래치 gen/gen.ts(저장소 밖), 53,930건)가 저장소 밖·비영속이다. Biome 를 올린 뒤 다시 열거할 수단이 없다. **Biome 정확 고정(`package.json` 의 2.6.8)과 묶어야 의미가 있다** | Biome 를 올리기 전 | (A) 면 불필요. (C) 면 생성기를 저장소에 반입(파일 1개 + 문서 1줄)하고 Biome 버전 변경 시 재실행을 문서·시험으로 강제 | 생성기가 저장소에 있고 "Biome 올림 → 재열거" 절차가 문서에 있거나, TD-1 로 이 필요가 사라졌다 |

> m-3 의 53,930건은 이번 런의 저장소 밖 스크래치 산출물 수치다(ADR-050 기준 근거 없음 — 참고값).

**근거**: 교육 문서 TD-3 (옛 교육 문서 `s1-5-boundary-rules-20261116-1724.md` — 통합 후 git 이력에만 있다) · 리뷰 r4(gitignore, 저장소에 없음).

---

## TD-4 — S1-6(CI 배선)이 넘겨받는 것 H-1~H-6

| 칸 | 내용 |
|---|---|
| **왜 지금 안 했나** | Q2(A) 로 배선은 S1-6 몫이고, 넘기면서 함께 가야 할 사실이다(계획 결함 아님). |
| **언제까지** | S1-6 계획의 입력으로. |
| **누가** | **S1-6** (`docs/design/11-implementation-plan.md` 95행). 11 의 S1-6 행에 반영했다(S1-6, 2026-11-25). |

| # | 사실(5단계 실측 — 근거는 이번 런 산출물, 저장소에 없음) | 닫는 방법 | 완료 판정 |
|---|---|---|---|
| H-1 | dependency-cruiser engines `^22\|\|^24\|\|>=26` ↔ 호스트 node 25.1.0. CLI 를 부르면 `ERROR: Your node version (25.1.0) is not supported`·종료 1. `arch` 는 Bun 이 API 로 부르므로 무관. 러너 node 버전은 확인할 수 없다 | `depcruise` CLI 단계(`depcruise-fmt`·`bunx depcruise` 등)를 두지 않는다. 꼭 두면 setup-node 로 22 또는 24 고정 | CI `arch` 잡이 `bun scripts/arch.ts` 로만 돌고 로그에 `Your node version` 이 없다 |
| H-2 | `@swc/core` postinstall 이 Bun 에서 차단(`bun pm untrusted`)되나 해는 없다 — 바이너리는 optionalDependencies 로 오고 `bun.lock` 에 `@swc/core` 본체 1항목과 `@swc/core-*` 플랫폼별 12항목(합 13). `node_modules` **캐시 키**에 os·arch·libc 가 빠지면 다른 플랫폼 바이너리가 복원되어 cruise 가 0 모듈로 끝나고 `GUARD-uncruised` 가 파일마다 빨강을 낸다(조용한 통과는 아니나 원인을 잘못 짚기 쉽다). `09` 50행에는 '캐시' 만 있고 키가 없다. `trustedDependencies` 등록 시 node 없는 이미지의 동작은 **미측정** | 신뢰 등록 안 함([`tech-stack.md`](tech-stack.md) 105행 결정 유지). 캐시 키에 `runner.os`·`runner.arch`·`bun.lock` 해시. `GUARD-uncruised` 가 줄줄이 뜨면 T8 부터 본다 | 캐시 키에 세 요소가 있고 T8 이 CI 에서 초록 |
| H-3 | 규모 시험 3개(`LIMIT_MS = 2000`): 부하 없음 12~13 / 40~47 / 123~143 ms. CPU 한 개에 12개를 겹치면(`taskset -c 0`) 247~334 / 423~525 / 1,350~1,505 ms, 가장 무거운 `importEnv80k` 의 여유가 약 1.3배(12회 통과). `09` 55행 `unit test` 잡이 `bun test` 를 매 PR 에 돌린다. 실제 러너는 **미측정** | ① 상대 비교(n 과 2n 의 시간비)로 바꾼다 ② 별도 잡으로 떼어 매 PR 에서 뺀다 ③ 상한을 올린다(가드 감도 7~12초가 줄어듦). **`retry` 로 덮지 않는다.** TD-1 이 규모 시험을 지우면 소멸 (→ 2026-11-17 S1-5b 가 규모 시험 3개를 삭제해 "시험이 없다" 를 충족 — S1-6 은 이 행을 확인만 한다) | 매 PR 게이트에서 시계 시험이 흔들리지 않거나 시험이 없다 |
| H-4 | 픽스처를 고쳐서는 CI `arch` 를 빨강으로 만들 수 없다. 설정이 `scripts/fixtures/` 를 제외하고 실저장소는 열거 7·purity 대상 0·cqrs 모듈 0 이기 때문이다. 빨강은 `bun test` 쪽에서만 난다. S1-6 완료 기준 "의도적 위반 PR 에서 빨강"(`11:95`)에 영향 | 위반 PR 이 `(apps\|modules\|packages)/<x>/src/` 아래에 파일을 하나 넣게 설계한다 | 그 PR 에서 `arch` 잡이 빨강이다 |
| H-5 | (S1-4 가 더함) `migration immutable`(`bun run migration:immutable`)은 `merge-base(기준, HEAD)` 를 쓴다. CI 의 얕은 checkout(`fetch-depth: 1`)이면 merge-base 가 나오지 않아 검사가 던지고(종료 1), `--base` 의 기본값 `main` 은 PR 대상이 다른 브랜치일 때 틀린다 | 잡이 `--base <PR 대상 브랜치>` 를 주고, checkout 은 전체 이력(`fetch-depth: 0`)으로 한다 | 마이그레이션을 고친 PR 에서 그 잡이 빨강이고, 마이그레이션이 없는 PR 에서 `변경 0` 으로 초록이다 |
| H-6 | (S1-4 가 더함) `test:integration` 은 환경변수 `TEST_DATABASE_URL`(슈퍼유저로 접속하는, 버려도 되는 Postgres 클러스터)이 없으면 **건너뛰지 않고 실패한다.** CI 잡이 그 값을 공급해야 한다 — 서비스 컨테이너의 `postgres` 슈퍼유저 URL 이면 된다(역할 `pf_*` 는 시험이 없을 때만 만들고 지우지 않는다) | `integration` 잡에 서비스 컨테이너 `postgres:18` 과 `TEST_DATABASE_URL` 을 둔다. 래퍼가 컨테이너를 띄우는 방식(G9)을 고르더라도 시험에는 URL 하나만 넘긴다 | CI 의 `integration` 잡이 `packages/db` 통합 시험 4개를 돌려 초록이다 |

### S1-6 처리 결과 (2026-11-25 — 워크플로 배선됨, **CI 러너 실행은 아직 없다**)

> **닫힘 (2026-11-28)** — CI 가 12잡 통과(PR #1)했고, 의도적 위반 PR #2 에서 `arch` 가 `B4-deep-module`·`B13-impl-module` 로 빨강, 변조 PR #3 에서 `migration-immutable` 이 빨강이 됨을 확인했다(H-4 실증). 아래 표의 "남은 확인 = 첫 CI 실행" 칸은 닫기 전 기록이며 지우지 않는다. 아래 "로컬 재현" 은 같은 명령을 호스트에서 돌린 것이라 러너의 설치·캐시·서비스 컨테이너 네트워킹은 증명하지 못한다(L4 는 사람, 불가 선언 근거는 S1-6 런 산출물).

| # | 무엇으로 닫았나 (`.github/workflows/ci.yml` · `.github/actions/setup-bun/action.yml`) | 로컬 재현 | 남은 확인 = 첫 CI 실행 |
|---|---|---|---|
| H-1 | `arch` 잡은 `bun run arch` 한 단계뿐이다. `depcruise` CLI·`bunx depcruise`·setup-node 단계가 없다 | `bun run arch` 종료 0(위반 0) | `arch` 로그에 `Your node version` 이 없다 |
| H-2 | `setup-bun` 캐시 키 = `bun-` + `runner.os` + `runner.arch` + `hashFiles('bun.lock')`, `trustedDependencies` 등록 안 함. **캐시 대상은 `~/.bun/install/cache` 이고 `node_modules` 가 아니다**(사용자 확인 Q2 — 설치가 매번 lock 을 대조한다) | 해당 없음 | 키 문자열에 세 요소가 보이고, `unit` 잡의 T8(`scripts/arch.test.ts`)이 초록 |
| H-3 | 규모 시험이 없다(`grep -rn LIMIT_MS scripts packages --include=*.ts` 0건). `unit` 잡에 재시도 옵션이 없다 | `bun test` 333 pass | 없음(확인만 하는 행) |
| H-4 | 위반 재현 절차를 로컬로 갈음했다(DV-018): `packages/kernel/src/` 에 `node:fs` 임포트 파일을 두면 `bun run arch` 가 `B7-kernel` 로 종료 1, 지우면 0 | 종료 1 → 0 | (선택) 위반 PR 에서 `arch` 잡 빨강 |
| H-5 | `migration-immutable` 잡이 `fetch-depth: 0` 으로 받고 `--base "origin/$BASE_REF"` 를 준다(`pull_request` 에서만) | `--base origin/dev`·`origin/main` 모두 `변경 0 · 위반 0` | 마이그레이션이 없는 PR 에서 `변경 0` 초록 (고친 PR 의 빨강은 `scripts/check-migration-immutable.test.ts` 가 임시 저장소로 증명하고 `unit` 잡이 돌린다) |
| H-6 | `integration` 잡의 서비스 컨테이너 `postgres:18` + 잡 환경변수 `TEST_DATABASE_URL` | 로컬 `postgres:18.6` 컨테이너에서 `bun run test:integration` 4파일 31 pass | 러너에서 같은 4파일이 초록 |

**근거**: 교육 문서 TD-4 (옛 교육 문서 `s1-5-boundary-rules-20261116-1724.md` — 통합 후 git 이력에만 있다) · [`../design/09-ci-cd.md`](../design/09-ci-cd.md) · [`../design/11-implementation-plan.md`](../design/11-implementation-plan.md).

---

## TD-5 — `bun test` 의 `.env` 자동 로드 (이전 런에서 이어짐)

> **닫힘 (2026-11-18, S1-3)** — 수단은 루트 `bunfig.toml` 최상위 `env = false` 이고, 시험은 `scripts/bunfig-env.test.ts`(D1 대조군: bunfig 없이 `.env` 값이 보임 / D2: 루트 `bunfig.toml` 복사 시 안 보임)다. **부작용: 저장소 루트에서 도는 모든 bun 명령(`bun <파일>`·`bun test`)이 `.env` 를 자동으로 읽지 않는다.** 루트에서 `.env` 를 읽어야 하는 명령 — S1-4 `db:migrate`, S1-7 `dev`·`db:seed`·`worker <cmd>`(02 §2.2 기동 시퀀스 순서) — 은 각자 `--env-file=.env` 로 명시 로드해야 한다(`--env-file` 은 여전히 읽는다. `bun run <스크립트>` 는 bunfig 와 무관하게 스크립트 셸에 `.env` 를 넣지 않는다). S1-6·S1-10 이 이 파일에 `[test] preload` 를 넣으면 D2 가 임시 디렉토리에서 `preload not found` 로 빨개진다 — 그때 D2 를 고치고 지우지 않는다. `bunfig.toml` 은 작업 디렉토리 기준이라 하위 디렉토리에서 돌리면 걸리지 않는다. 아래는 닫기 전 기록이며 지우지 않는다.

| 칸 | 내용 |
|---|---|
| **무엇** | `bun test` 가 `.env` 를 자동으로 읽는다. S1-1 커밋(`bacf2e2`) 메시지가 "알려진 한계" 로 적었다. S1-5 런 1단계 실측(근거: 이번 런 산출물, 저장소에 없음): 차단은 설정 파일 최상위 `env = false` 또는 `--no-env-file` 이 유효하고 `[test]` 표 안은 무효다. |
| **왜 지금 안 했나** | S1-5 런 Q3 에서 사용자가 (B) "문서 미반영, KB 만" 을 확정했다(`design/02` 는 변경하지 않음). 그래서 **이 사실은 문서에 없고 KB 에만 있다.** 단 `02-dev-environment.md:170` 의 변경은 `.gitignore` 의 `!.env.example`(D30)이며 이 항목과 무관하다. |
| **언제까지** | S1-3 (S1-1 커밋 메시지는 S1-2·S1-3 을 지정했으나 S1-2 는 해당 없음 — kernel 시험은 환경을 읽지 않는다, S1-2 계획). 시험이 `.env` 값에 기대기 시작하는 첫 작업 전. |
| **누가** | S1-3 의 담당 계획. 문서 반영은 사용자가 Q3 를 다시 열 때만. |
| **닫는 방법** | `bun test` 를 `--no-env-file` 로 돌리거나 설정 파일 최상위 `env = false` 를 둔다. 어느 쪽을 쓸지와 문서 반영 여부는 그때 정한다. |
| **완료 판정** | `.env` 에 값을 넣고 `bun test` 에서 읽히지 않음을 보이는 시험 1개(제안), 또는 Q3 를 뒤집어 `design/02 §5` 에 사실이 적힘. |

**근거**: 교육 문서 TD-5 (옛 교육 문서 `s1-5-boundary-rules-20261116-1724.md` — 통합 후 git 이력에만 있다) · 커밋 `bacf2e2`.

---

## TD-6 — 계획이 이미 이월한 범위 (담당이 문서에 있다)

새 부채가 아니라 **이월 목록**이다. 담당이 문서에 있으므로 별도 기한을 만들지 않고 각 담당 작업의 시작 시점을 기한으로 본다.

| 항목 | 담당 | 비고 |
|---|---|---|
| **(2026-12-01 닫힘 — `scripts/check-cqrs.ts` `B3-adapter-table` · `bun run arch`)** B3 어댑터 스키마 대조 | S2-1 경계 ④(DB 런) | DV-005, `11` 의 S2-1 행. 2026-11-30 경계 ①~③ 은 어댑터 스키마를 만들지 않아 판정 재료가 없다 — 스키마·`PgSessionRepository` 와 함께 닫는다 |
| **(2026-11-27 닫힘 — `scripts/check-migration-isolation.ts` · `bun run check:migration-isolation`, CI `migration-immutable` 잡의 둘째 단계)** B14 SQL 절 | S1-18 | DV-005, `11` 의 S1-18 행 |
| **(2026-11-28 닫힘 — 실제 모듈 `modules/identity` 가 두 파일을 만들었고 `kind: "none"` 을 더해 형식을 확정했다)** `port-kinds.json`·`cqrs-exceptions.json` 형식 | S2-1 | 실제 모듈 없이 정함 — 계획이 스스로 가장 약한 고리로 적음. 바뀌면 선언·픽스처·`check-cqrs` 가 함께 다시 쓰인다 |
| 실저장소 `@pf/*` 워크스페이스 해석 | S1-3(패키지 간) | S1-2: 자기 참조(`packages/kernel/test` → `@pf/kernel`)가 tsc·`bun test`·`bun run arch` 에서 해석됨 — 실측 배치는 isolated(`node_modules/.bun/` 있음, `node_modules/@pf` 없음). 패키지 간 해석은 kernel 을 의존하는 첫 패키지가 잰다. **S1-3 실저장소 실측(2026-11-18, `packages/config`)**: `"@pf/kernel": "workspace:*"` 선언 있음 — `bun run typecheck`·`bun test packages/config`·`bun run arch` 종료 0, 링크 `packages/config/node_modules/@pf/kernel -> ../../../kernel`. 선언 없음(`dependencies` 를 지우고 `bun install`) — `typecheck` 종료 1(`TS2307`, 그 결과로 `@ts-expect-error` 가 쓸모없어져 `TS2578` 이 따라 난다), `bun test` 는 `Cannot find module '@pf/kernel'`, `arch` 는 `unresolvable packages/config/src/loader.ts → @pf/kernel` 위반으로 종료 1. 선언을 복원하고 `bun install` 을 다시 돌려 `package.json`·`bun.lock` 이 바이트까지 같음을 확인했다 |
| **(2026-11-28 닫힘 — B14 기준으로 01 §2 다이어그램의 `GB → ID`·`RT → ID` 를 지웠다, DV-039)** B6 조립 경로 모호점·`GB → ID` 다이어그램 충돌 | S2-1 | 01 §5 "문서 자체의 모호점" 에 적혀 있다. B12 는 범위 밖(제안 단계) |

**근거**: 교육 문서 TD-6 (옛 교육 문서 `s1-5-boundary-rules-20261116-1724.md` — 통합 후 git 이력에만 있다) · [`../design/11-implementation-plan.md`](../design/11-implementation-plan.md).

---

## TD-7 — S1-2(kernel) 가 남긴 것 (2026-11-17)

S1-2 런이 **알면서 닫지 않은 것**의 모음이다. 코드는 `98ceec8` 로 들어갔고 L2 검증을 통과했으며, 아래는 그 코드가 **다른 작업에 넘기는 대가와 비어 있는 자리**다. 항목마다 담당이 다르므로 한 묶음으로 쓰되 **기한은 각 담당 작업의 시작 시점**이다(TD-6 과 같은 방식). 표의 H-n 은 영향분석 인계 번호(런 산출물, 저장소에 없음)이고 교육 문서 `## 이번에 닫지 않은 것` 에 같은 목록이 있다.

| 칸 | 내용 |
|---|---|
| **무엇** | 아래 항목 표 7-1 ~ 7-11. 코드 결함이 아니라 **kernel 의 설계 결정(닫힌 `AppErrorKind`·`Instant=Date`·평면 유니온)이 소비자에게 치르게 하는 비용**과 **담당이 없는 구현체**다. |
| **왜 지금 안 했나** | S1-2 의 완료 기준(오류 계층·`Result` 단위 시험, 오류→HTTP 표 시험)은 닫혔고, 각 항목은 그 값을 **쓰는 작업**(소비 패키지·CM-03·CI)이 있어야 실제 모양이 정해진다. 소비자가 0 인 지금 고치면 추측으로 고치게 된다. 7-1 은 계획이 담당 행이 없음을 발견했으나(R13) 행을 만드는 것은 사용자 몫이라 만들지 않았다. |
| **언제까지** | 항목별로 다름 — 표의 **담당** 칸. 가장 이른 것은 S1-3(7-3), 가장 위험한 것은 S1-7 이전(7-1). |
| **누가** | 표의 담당 칸. **미배정이 셋**(7-1·7-10·7-11)이고 임의 ID 를 만들지 않았다. 7-11 은 담당 없이 2026-11-18 에 닫혔다(남은 미배정 7-1·7-10). |
| **닫는 방법** | 항목별 — 표의 마지막 칸. |
| **완료 판정** | 항목별로 표에 적었다. 공통: 닫을 때는 이 절의 행을 지우지 않고 [닫힌 항목](#닫힌-항목) 으로 옮긴다. |

| # | 무엇 | 왜 문제인가 | 담당 · 기한 | 닫는 방법 |
|---|---|---|---|---|
| 7-1 | **(2026-11-26 닫힘 — W2 가 `packages/infra/src/system/` 에 두 구현을 만들었고 S1-7 조립 루트가 `apps/*/src/compose/boot.ts` 에서 꽂는다)** **`SystemClock`·`UuidV7Generator` 의 담당 작업이 없다.** kernel 은 `Clock`·`IdGenerator` 인터페이스만 만들었고(R13), 16 §14 가 설계한 **실구현체**를 만드는 행이 `11` 에 없다(`FakeClock`·`FakeIdGenerator` 는 `11` 의 S1-10 testkit 행이 이미 적고 있으므로 비어 있는 것은 실구현 쪽이다). | S1-7 조립 루트가 주입할 실구현이 비어 있고, kernel 은 시간·난수를 쓰지 않는 층이라(B2) 그 구현체는 다른 패키지에 둬야 한다. | **미배정** · S1-7 이전 | 사용자가 `11` 에 행을 더하거나 S1-7·S1-10 범위에 흡수시킨다. 위치(`packages/infra` 로 보이나 정해지지 않음)를 그때 정한다. |
| 7-2 | **(2026-11-18 닫힘 — `domain.ts` 주석 한 줄)** **`ValueObject<Instant>` 의 기본 `equals` 가 참조 비교다**(리뷰 잔여 m-3, H-7). `Instant` 가 `Date` 라 같은 시각의 두 값이 다르다고 나온다. | 계획 T2 가 정한 동작 그대로라 결함은 아니고, **시각 값 객체를 만드는 사람마다 직접 걸린다.** | S2 첫 모듈 · 그 값 객체를 만들기 전 | `domain.ts` 의 `ValueObject` 주석에 "`Date`·`Instant` 필드는 `equals` 를 덮어쓴다" 한 줄(리뷰 r1 의 m-3 제안 문면), 또는 모듈 VO 가 `equals` 를 덮는다. |
| 7-3 | **(S1-3 에서 닫힘 2026-11-18)** **소비 패키지의 `"@pf/kernel": "workspace:*"` 선언 규칙이 문서에 없다**(H-2). 선언하면 `tsc`·`bun test`·`arch` 가 통과하고 안 하면 셋 다 실패한다는 것을 저장소 밖 사본에서 쟀다. | ADR-052 결정 5("적어 둔 의존만으로 타입검사")가 isolated 링커 덕에 자동으로 지켜지지만 **그 사실이 어디에도 안 적혀 있어** 링커 설정이 바뀌면 조용히 풀린다. | **S1-3** (kernel 을 의존하는 첫 패키지) | 패키지 간 해석을 실저장소에서 재고 `01 §1.1` 또는 `§4` 에 규약 한 줄을 적은 뒤, 위 TD-6 의 `@pf/*` 행을 실측 결과로 바꾼다. **닫힘 — 01 §2 에 규약 한 줄(`01-repository-structure.md` §2), TD-6 `@pf/*` 행에 실측을 적었다.** |
| 7-4 | **`AppErrorKind` 가 18종으로 닫혀 있다**(H-3). 402(`PaymentDeclinedError`)·202(`PaymentPendingError`)·검증 계열 422(`ScanMismatchError`) 등 Phase 문서가 쓰는 상태는 kind 를 더해야 표현된다. | kind 추가는 kernel 공개 표면 변경이라 ADR-052 의 버전 경계를 올린다. 그것이 major 인지는 `errorToResponse` 의 짜임(전수 `Record<AppErrorKind, …>` 인가)에 달려 있어 **아직 추측**이다. | **CM-03**(`errorToResponse`)·Phase 2·3 계획 | CM-03 이 전수 매핑을 쓰는지 정하고 kind 추가의 버전 영향을 계획에 적는다. 202 는 오류가 아니라 응답 코드라 `Result` 성공 쪽으로 보내는 방향도 선택지다(이행 비용 미측정). |
| 7-5 | **(S1-11 몫 2026-11-26 닫힘 — `modules/observability/src/error-fields.ts` 가 `err.kind` 를 `DomainError`/`InfraError`/그 밖으로 가르고 `err.code` 는 `AppError.code` 다. 계약 DTO 몫은 2026-11-27 닫힘 — `modules/events-contract/src/errors.ts` 의 `ContractErrorDto { code; message; traceId }` 가 판별을 `code` 로 하고 `kind`·`name` 을 싣지 않는다)** **오류의 직렬화 경계가 문서와 다르다**(H-4·H-5). `JSON.stringify` 는 `name`·`code`·`httpStatus`·`retryable`·`details` 만 내고 `kind`·`message`·`cause` 는 안 낸다(`kind` 는 프로토타입 접근자). 계획 R-3 은 서비스 사이 판별을 `kind` 로 적었으나 실제로 실리는 것은 `name` 이다. 로그 필드 `err.kind`(`17-ops-observability.md:693`, `domain\|infra\|unexpected`)와 kernel `AppError.kind`(클래스 이름)는 **이름이 충돌**한다. | 추출 게이트(S1-18)가 사본 사이 판별을 `kind` 위에 세우면 운영에서 모든 도메인 오류가 500 으로 나간다(외부 시각 I-1). | **S1-18**(계약·추출 게이트) · **S1-11**(관측) · CM-03 | 판별 필드를 `name`·`code` 로 쓰거나 계약 DTO 에 own `kind` 를 명시한다. 로그 `err.kind` 는 `DomainError`/`InfraError` 판별로 만든다. |
| 7-6 | **이벤트 payload 의 `Instant`(Date) 는 JSON 왕복 뒤 문자열이다**(H-6). DB `now()` 컬럼이 마이크로초라 `Date` 로 읽으면 잘릴 수 있다 — **쓰는 쿼리가 없어 추측이다.** | 역직렬화 규칙 없이 동등 비교 키로 쓰면 값이 어긋난다. | 13-events 파이프라인 · **S1-4**(`packages/db`) | payload 역직렬화에 시각 복원 규칙을 두고, 읽은 시각을 동등 비교 키로 쓰지 않는다. |
| 7-7 | **M-1 타입 가드와 DV-009 조기 반환 가드가 `bun run check`(tsc) 에서만 판정된다**(H-8). `bun test` 만으로는 안 돈다. | 검증 매니페스트에 `check` 가 등록돼 있어 지금은 잡히지만, CI 가 `bun test` 만 돌리면 `APP_ERROR_TABLE` 의 `readonly` 가 풀려도 모른다. | **S1-6**(CI) · TD-4 와 같은 자리 | CI 에 `bun run check` 잡을 넣는다. TD-4 의 H-4(CI 에서 의도적 위반이 `arch` 를 빨갛게 만드는지)와 함께 본다. **(S1-6 배선됨, 첫 CI 실행 확인 대기)** `ci.yml` 의 `typecheck` 잡이 `bun run typecheck`(`tsc -b --noEmit`)를 돌린다 — `check` 는 lint·typecheck 를 묶은 것이라 CI 는 둘을 별도 잡으로 둔다. |
| 7-8 | **(2026-11-30 닫힘 — 결론: B3 는 인터페이스가 아니라 디렉토리로 구분한다. `QueryHandler` 값을 `CommandHandler` 에 대입해도 `tsc` 가 통과하고(임시 파일로 실측, 종료 0), `CommandHandler` 를 `modules/*/src/usecase/query/` 에 둬도 컴파일러·B3 둘 다 못 잡는다 — 한계로 기록하고 브랜드 필드는 더하지 않는다. 방향 판정은 `modules/*/src/usecase/{command,query}/` 경로와 임포트한 포트의 kind 로만 일어난다. 양성 시험: `scripts/check-cqrs.test.ts` 의 `kind none 과 usecase 방향 (S2-1 identity 형)` — query → 쓰기 포트는 `B3-query-write`)** **`CommandHandler`·`QueryHandler` 가 빈 확장 인터페이스라 컴파일러가 구분하지 못한다**(외부 시각 I-17). 서로 대입된다. | "타입으로 분리"(00 §4.3 취지)가 구조적 타입에서 저절로 생기지 않는다. 구분을 B3(`check-cqrs`)가 대신하는지는 **교육 문서가 "단정 못함"으로 표시**했다 — 확인하지 못했다. | **S2-1** (TD-6 의 "B3 어댑터 스키마 대조" 와 함께) | 첫 usecase 에서 `check-cqrs` 가 두 인터페이스를 구분하는지 양성 시험으로 확인하고, 안 되면 브랜드 필드를 더하거나 B3 에 규칙을 넣는다. |
| 7-9 | **`GithubUpstreamError` 의 `github_rejected` 상태(502) 가 16 §6.5 순서도와 충돌한다.** 어느 쪽이 맞는지 판정하지 않았다. | `errorToResponse` 를 만들 때 표(kernel)와 순서도(16)가 서로 다른 상태를 낸다. | **CM-03** | 둘 중 정본을 정하고 다른 쪽을 고친다(DV 행으로 기록). |
| 7-10 | **설계 문서의 오류 이름·상태를 kernel 표와 기계로 대조하는 장치가 없다.** S1-2 에서 `11-guestbook-write.md` 가 틀린 클래스를 적고 있었는데(H-1) 영향분석의 사람 눈 대조가 찾았다. 계획의 문서 대조가 **바꾼 이름만** 찾고 표와 값이 다른 행은 찾지 않았다(KB 교훈). | 같은 종류의 어긋남(문서대로 구현하면 422 가 아니라 409 가 나가는 식)이 다른 문서에도 남아 있을 수 있다. 직접 연 문서에서는 틀린 짝이 0줄이었으나 **전수는 아니다.** | **미배정** · 오류 표를 쓰는 두 번째 작업 전 | `APP_ERROR_TABLE` 의 클래스·상태·code 를 읽어 `docs/design/` 의 오류 표 행과 대조하는 스크립트(`check:trace` 류 — S1-16 이 비슷한 일을 한다). 담당은 사용자가 정한다. |
| 7-11 | **(2026-11-18 닫힘 — 규칙 목록에 `Temporal.Now`, 양성 시험 7종이 고치기 전 엔진에서 빨강)** **`B2-time-random` 금지어에 `Temporal.Now` 가 없다.** Bun 1.4.4 는 `Temporal` 을 내장하는데 AST 판정으로 바뀐 `check-purity`(S1-5b, TD-1 닫힘)의 규칙 목록에도 `Temporal.Now.*` 가 없어 domain·service 코드가 시계를 걸리지 않고 읽는다(S1-2 영향분석이 발견). 엔진을 바꿔도 **규칙 목록에 넣어야** 닫히는 종류다. | 시간 직접 호출 금지가 첫 제품 모듈에서 조용히 샌다(B2). 실측 근거는 `.pipeline-dev/` 산출물이라 저장소에 없다 — 닫을 때 시험이 근거가 된다. | **미배정** · S2-1 이전 | `check-purity.ts` 의 시간·난수 규칙에 `Temporal.Now` 접근을 더하고 양성 시험(`Temporal.Now.instant()`·`Temporal.Now.plainDateISO()` 등)을 **고치기 전 엔진에서 빨강**으로 확인한다. 01 §5 B2 칸에도 한 줄. |

### 이 절에서 이미 닫은 것 (기록용)

- **H-1** — `11-guestbook-write.md:807·808`(와 같은 결함인 `:634`)의 오류 이름을 kernel 정본으로 고쳤다. S1-2 커밋 `98ceec8`(03-implementation-r3, 재리뷰 🟢). 닫은 항목 표에는 올리지 않는다(TD 번호를 받은 적이 없다).

### 확인하지 못한 것 (부채가 아니라 미확인)

- 실제 CI 러너·Windows 에서의 isolated 링크, Node 계열 도구가 `exports` 의 `.ts` 를 런타임에 임포트하는 경우. **S1-6** 이 CI 를 배선했고(2026-11-25) 첫 CI 실행이 실측 자리다. TD-4 의 H-1(node 25.1.0 engines)과 같은 부류다.

**근거**: 교육 문서 S1-2 (옛 교육 문서 `s1-2-kernel-20261117-1532.md` — 통합 후 git 이력에만 있다) · 커밋 `98ceec8` · [`../deviation-log.md`](../deviation-log.md) DV-009~011 · [`../design/11-implementation-plan.md`](../design/11-implementation-plan.md).

---

## TD-8 — S1-4(`packages/db`) 가 남긴 것

S1-4 는 완료 기준과 후속이 코드로 기대는 계약까지만 구현했다. 아래는 **알면서 미룬 것**이다. 설계 문서와 어긋난 곳은 [`deviation-log.md`](../deviation-log.md) DV-015~017 에 있다.

| # | 무엇 / 왜 지금 안 했나 | 누가 · 언제까지 | 닫는 방법 / 완료 판정 |
|---|---|---|---|
| 8-1 | **(2026-12-01 닫힘 — 느린 tx `warn`·`TxOptions.name`·계측 호출 경로는 아래 `닫힌 항목`, 지표 노출 몫은 8-11 로 이월)** **UoW 지표·느린 tx 로그·연결 오류 분류가 없다.** (재시도·직렬화 분류는 2026-11-30, 연결 불가·시간 초과 분류는 2026-12-01 닫힘. 값은 설계 `16-cross-cutting.md` §8.7 이 이미 정했다: 재시도 2회·지터 20~50ms·대상 SQLSTATE 40001/40P01.) 남은 것은 8-11 이다 | — | 8-11 참조 |
| 8-2 | **`assertUpToDate`(기동 시 마이그레이션 확인)가 없다.** 모듈별 "기대 버전"의 정의(저널 마지막 `when`? 항목 수?)가 설계에 없다 | **미배정** · S1-7 조립 루트가 기동 순서를 정하기 전 | 기대 버전을 정의하고 `MigrationBehindError` 로 거절한다. 완료: 한 항목 덜 적용된 DB 에서 기동이 거절되는 시험 |
| 8-3 | **(2026-11-26 닫힘 — `DbPool.stats()`(Bun.SQL 이 주는 `max` 만)·`close(deadlineMs)`(필수 인자)·`ping`)** **`DbPool.stats()`·`close(deadlineMs)`가 없다.** 생명주기(종료 순서·기한)는 조립 루트의 몫이다. 지금 `close()` 는 기한 없이 닫는다 | **S1-7** | `ShutdownCoordinator` 와 함께 풀 통계·종료 기한을 더한다 |
| 8-5 | **drizzle-kit 이 쓰는 저널 형식(공백 2칸)과 Biome(탭)이 충돌한다.** 첫 모듈이 `modules/**` 에서 생성하는 `_journal.json` 이 `bun run lint` 에서 형식 오류로 걸릴 수 있다. S1-4 의 픽스처는 손으로 탭으로 썼다 | **S2-1** (첫 모듈) | `biome.json` 에서 저널을 제외하거나 생성 뒤 포맷하는 단계를 `db:generate` 에 둔다. 완료: 생성 직후 `bun run check` 초록 |
| 8-6 | **마이그레이션 잠금 대기에 시간 상한이 없다.** 다른 실행기가 잠금을 쥐고 멈추면 `db:migrate` 가 무한히 기다린다. 새 수치를 만들지 않으려고 두지 않았다(D-8) | **미배정** · 배포 파이프라인 작업 전 | 대기 상한(`lock_timeout` 류)을 정하고 초과 시 `Err`. 완료: 잠금을 쥔 채 두고 상한 뒤 `Err` 로 끝나는 시험 |
| 8-7 | **`roles.json` 의 `roles` 목록에서 뺀 역할의 기존 권한은 회수되지 않는다.** 회수 대상은 이번 명세가 아는 역할(`PUBLIC` + `roles`)뿐이라 목록에서 빠진 역할은 어떤 문장의 대상도 아니다 — 명세가 더는 모르는 이름을 코드로 닫을 수 없다(L3 재현: 역할까지 뺀 재적용 뒤 `USAGE` 가 남음). 역할 생성과 마찬가지로 역할 수명 관리의 몫이다 | **미배정** · 관리 역할을 처음 폐기하기 전 | 역할을 폐기할 때 사람이 `DROP OWNED BY <역할>` → `DROP ROLE <역할>` 을 실행한다(`roles.json` 에서 빼기만 하면 안 된다). 역할 수명 관리를 넣을 때 폐기 목록을 명세가 알게 한다. 완료: 폐기한 역할로 접속·권한 질의가 거부되는 시험 |
| 8-8 | **(2026-11-27 닫힘 — WSL2(Ubuntu 26.04)·Docker 에서 완료 판정 통과: 빈 compose → `01-roles.sh` 가 역할 4개를 만듦(`01-roles.sh: 역할 생성 완료`) → `db:migrate` 종료 0 이고 두 번째 실행도 0)** **`db:migrate` 는 `roles.json` 의 관리 역할이 클러스터에 먼저 있어야 성공한다.** 첫 모듈 마이그레이션이 `pf_migrations` 스키마를 만든 순간부터 필요하다 — 역할이 없으면 마이그레이션은 커밋되고 권한 단계에서 종료 1(`role "pf_api_rw" does not exist`, 이력은 남는다. L3 재현). 역할은 `postgres` 최초 기동 init SQL 이 만든다는 설계(`docs/design/10-security.md` §5.1)이고 S1-4 는 역할 생성 SQL 을 범위에서 뺐다(0단계 Q4) | **S1-7**(로컬 compose) · 배포 파이프라인 작업 | init SQL 이 `roles.json` 과 같은 이름의 역할을 만든다. 완료: 빈 compose 에서 init → 모듈 1개 이상으로 `bun run db:migrate` 종료 0 |
| 8-9 | **(2026-11-26 닫힘 — `scripts/run-as.ts` 가 `DATABASE_URL_<ROLE>` 을 자식의 `DATABASE_URL` 로 매핑하고 `db:migrate` 는 `run-as.ts MIGRATOR` 를 거친다. `DATABASE_URL_MIGRATOR` 만 있고 Postgres 가 없을 때 종료 1(연결 실패), 변수가 없으면 78)** **로컬 템플릿 `.env` 로는 `db:migrate` 가 종료 78 이다.** `.env.example` 은 `DATABASE_URL_API`·`_GATEWAY`·`_WORKER`·`_MIGRATOR` 넷만 갖고 `db:migrate` 는 `DATABASE_URL` 하나만 읽는다. 매핑은 `dev` 스크립트 몫이라 적혀 있지만(`docs/design/02-dev-environment.md` §5) `db:migrate` 는 `dev` 를 거치지 않는다 | **S1-7** | `db:migrate` 가 로컬에서 `DATABASE_URL_MIGRATOR` 를 `DATABASE_URL` 로 매핑하게 하거나 템플릿·문서가 `DATABASE_URL` 을 직접 두게 한다. 완료: `cp .env.example .env` 후 값만 채우고 `bun run db:migrate` 가 78 이 아니다 |
| 8-10 | **(2026-12-01 닫힘 — ⓑ 로 닫았다: UoW catch 가 드라이버 출신 오류의 `cause` 를 싣지 않고 `details.sqlstate`·`clientCode` 만 싣는다. 아래 `닫힌 항목`)** **실패 질의의 바인드 파라미터가 오류 `cause` 에 남는다.** Drizzle 은 실패한 질의를 `DrizzleQueryError` 로 감싸며 메시지에 바인드 파라미터를 싣고(`Uint8Array` 는 10진 쉼표 나열), UoW 는 던져진 오류를 `TransientError`·`PermanentError` 의 `cause` 로 보존한다(`packages/db/src/unit-of-work.ts` 의 `run` catch). identity `PgSessionRepository` 만 `cause` 없이 사상하고(`toAppError`) events `PostgresAuditWriter`·infra `PostgresEventTransport` 는 정화 없이 흘린다. 지금 `cause` 를 펼치는 로그 싱크는 0곳이다 — `errorFields` 는 `err.code`·`err.kind` 와 unexpected 의 `stack` 만 싣고, `stack`·`JSON.stringify` 에는 `cause` 가 안 실린다(`Bun.inspect`·`console.error` 에는 실린다). 설계 16 §8.7 "SQL 파라미터 값은 기록하지 않는다" 를 지키는 것이 지금은 싱크의 우연이다. 이번 런 실측(근거: gitignore 된 `.pipeline-dev/` 산출물, 저장소에 없음) | **미배정** · S2-2 이전 — 요청 경로의 오류 로그(16 §6.6)를 조립하기 전 | 둘 중 하나: ⓐ `@pf/db` 에 `classifyDbError` 기반 공용 사상(`cause` 없이 SQLSTATE·클라이언트 코드만)을 두고 어댑터가 쓴다 ⓑ UoW 가 `cause` 를 정화된 값으로 바꾼다. 완료: 파라미터를 실은 실패 질의를 `uow.run` 으로 돌린 뒤 요청 경로 로그 출력과 그 오류의 `Bun.inspect` 에 그 값이 없는 통합 시험 |
| 8-11 | **UoW 지표가 아직 `/metrics` 로 나가지 않는다.** `PostgresUnitOfWork` 의 셋째 인자 `TxObservers.metrics`(`TxMetrics.retried(reason)`·`finished(usecase, outcome, seconds)`)가 호출 경로까지 있지만 받는 구현이 없다 — 지표 레지스트리 어댑터(`MetricsRegistry`·`LabelPolicy`·`MetricsBackend`, 설계 `17-ops-observability.md` §302~307)와 api `/metrics` 라우트(`apps/api/src/compose/routes.ts` 는 `/healthz`·`/readyz` 뿐)가 없고 HTTP 지표·도메인 지표와 공용이라 UoW 한 소비자의 모양으로 정하지 않았다(2026-12-01 체크포인트 A Q1 (B)). `createApiPorts` 는 `log` 만 꽂는다. 구현이 지켜야 할 계약: `TxMetrics` 구현은 던지지 않는다(UoW 가 호출을 감싸지 않아 던지면 커밋된 트랜잭션이 예외로 보일 수 있다). `app` 레이블은 구현이 붙인다. `usecase` 는 코드 상수만이다 | **미배정** · 지표 레지스트리·`/metrics` 를 만드는 행 — 그 전 | `pf_db_tx_retries_total{app,reason}`·`pf_db_tx_duration_seconds{app,usecase,outcome}`(버킷은 17 §307 제안값)을 정의하고 `TX_RETRY_REASONS`·`TX_OUTCOMES`(`@pf/db` 공개)로 레이블 값을 선초기화한 뒤 `createApiPorts` 가 `metrics` 를 꽂는다. 완료: 지표 두 종이 `/metrics` 에 보이는 시험 |

**근거**: [`../design/features/16-cross-cutting.md`](../design/features/16-cross-cutting.md) §3.4·§8 · [`../adr/ADR-025-query-layer.md`](../adr/ADR-025-query-layer.md) · [`../design/11-implementation-plan.md`](../design/11-implementation-plan.md) S1-4.

---

## TD-9 — S1-8(`PostgresEventTransport`)이 남긴 것

전달 어댑터는 표를 소유하지 않는다(F16 §10.2). 통합 시험이 쓸 inbox 표를 **실제 마이그레이션이 아니라 시험 전용 DDL** 로 두었다 — 마이그레이션은 추가 전용이라, 그 표를 실제로 쓰는 S3-4 가 열·인덱스를 바꾸고 싶을 때 고쳐 쓰지 못하고 보정 마이그레이션을 쌓아야 하기 때문이다(계획 Q9-A — 체크포인트 A 에서 사용자가 확정).

| # | 무엇 / 왜 지금 안 했나 | 누가 · 언제까지 | 닫는 방법 / 완료 판정 |
|---|---|---|---|
| 9-1 | **시험 전용 inbox 표(`packages/infra/test/integration/fixtures/inbox.sql`)가 실제 inbox 와 어긋날 수 있다.** 열은 DBS §4-5 공통 형태의 일부이고 `arrival` 은 시험 전용 열이다. 실제 inbox 마이그레이션이 없어 지금은 맞출 대상이 없다. (2026-12-07: 이 시험의 Drizzle 표 `payload` 열을 내장 `jsonb` 에서 `@pf/db/columns` 의 `jsonbObject` 로 바꾸고, 커밋 시험이 `jsonb_typeof(payload)='object'` 를 단언한다 — 내장 `jsonb` 로 되돌리면 3행 모두 `string` 으로 빨강. S3-4 가 실제 표로 바꿀 때도 같은 열 형식을 쓴다. 시험의 `objectPayload`(봉투 payload `unknown` → 객체 좁히기)는 소비자가 이 시험 하나라 올리지 않았다 — 구독 모듈이 같은 좁히기를 필요로 하면 S3-4 가 공용 헬퍼로 올린다) | **S3-4** · inbox 마이그레이션을 만들 때 | 이 fixture 를 실제 inbox 마이그레이션 적용(`runMigrations`)으로 바꾸고 `storeInInbox` 가 실제 열을 쓰게 한다. 완료: `inbox.sql` 삭제, `postgres-event-transport.test.ts` 가 마이그레이션된 표로 초록 |

---

## TD-10 — S2 identity 스켈레톤이 남긴 것

출처는 S2 identity 스켈레톤(`@pf/identity`, S2-1~S2-6)의 계획·리뷰·영향분석이다. 근거 산출물은 gitignore 된 `.pipeline-dev/s2-skeleton/` 에만 있어 ADR-050 의 표기에 따라 **사실만** 옮긴다. 각 행은 무엇이 부딪히는지·누가 언제·닫는 방법의 선택지·완료 판정까지만 적고, 방법의 선택은 담당 행이 정한다.

| # | 무엇 / 왜 지금 안 했나 | 누가 · 언제까지 | 닫는 방법 / 완료 판정 |
|---|---|---|---|
| 10-1 | **(2026-12-12 닫힘 — 아래 `닫힌 항목`)** S2-3 의 `HmacOAuthStateCodec` 가 `createHmac(...).update(...)` 를 쓰면 `check-purity` B11-write(`scripts/check-purity.ts:291`·`:371-380`, 예외 경로 `:343-347`)가 `modules/*/src/adapter/crypto/` 에서도 `.update(` **호출**을 객체와 무관하게 막아 `arch` 가 빨개진다. (S2-1 몫 — 포트 `add` 로 개명, `Sha256TokenHasher` 는 `Bun.CryptoHasher.hash` 정적 호출 — 은 2026-12-01 닫힘, 아래 `닫힌 항목`.) | S2-3(`HmacOAuthStateCodec`) — 첫 호출을 쓰기 전 | `.update` 를 부르지 않는 API(`crypto.subtle` HMAC)로 피하거나 B11 규칙을 조정(ADR-025)한다. 판정: 그 어댑터가 든 상태로 CI `arch` 녹색 |
| 10-3 | **(2026-12-07 닫힘 — 아래 `닫힌 항목`)** `CliCommand.run` 이 동기 `number` 다(`apps/worker/src/cli/run-cli.ts` 의 `CliCommand` 타입(편집 전 4-8행)) — `runRevokeSessions` 는 `Promise<number>` 다. F10 의 `worker admin revoke-sessions` 는 두 낱말 하위 명령이다. | S2-6 — 명령을 등록할 때 | 명령표 타입·`runCli`·`main.ts` 를 비동기로 넓힌다. 판정: 등록 후 worker CLI 시험이 종료 코드를 단언 |
| 10-4 | **(2026-12-09 닫힘 — 아래 `닫힌 항목`)** `SESSION_TTL_DAYS` 스키마(`packages/config/src/schemas/fields.ts:11` `field.int({ default: 7 })`)는 여전히 0·음수·과대값을 받는다. 검증은 `SessionPolicy.create` 가 한다(2026-12-01 닫힘 — 아래 `닫힌 항목`). 남은 것은 조립(S2-2)이 `create` 의 `Err` 를 **설정 오류로 멈추게** 올리는 것이다 (리뷰 m-2). | S2-2 — `SessionPolicy` 를 조립하는 행, 그 조립 전 | 조립에서 `Err` 를 그대로 삼키지 않고 기동 실패로 올린다. 판정: 0·음수 값으로 조립하면 설정 오류로 멈추는 시험 |
| 10-5 | **(2026-12-09 S2-2 몫 닫힘 — 아래 `닫힌 항목`. 남은 것은 S2-4 의 `AdminPolicy` 조립)** 층마다 표현이 다르다 — `GithubId` 는 `bigint`(`modules/identity/src/domain/github-id.ts:4`)이고 `AdminPolicy` 는 `ReadonlySet<bigint>` 를 받지만 `ADMIN_GITHUB_IDS` 는 `field.csvInt()` 가 `readonly number[]` 로 준다(`packages/config/src/schemas/fields.ts:16`). `bigint` 가 로그·응답의 `JSON.stringify` 에 닿으면 `TypeError` 가 난다(영향분석 6차원). | S2-4(`AdminPolicy` 조립) · S2-2(응답·로그) | 조립에서 변환 지점을 하나로 정하고, 응답·로그에는 문자열로 싣거나 싣지 않는다. 판정: `ADMIN_GITHUB_IDS` 로 조립한 `AdminPolicy` 시험 + 직렬화 경로 시험 |
| 10-7 | **(2026-12-12 닫힘 — 아래 `닫힌 항목`)** CM-02 멱등 장치(`IdempotencyStore`·`Idempotent` — `docs/design/features/16-cross-cutting.md:659` 가 kernel 포트로 둔다)의 담당 행이 11 plan 에 없다. UoW 가 연결 끊김을 `TransientError`(503·retryable)로 내므로(2026-12-01 TD-8 8-1 분류 몫) COMMIT 도중 끊김(결과 불명) 뒤의 재요청을 한 번만 적용하는 장치도 이 행이다 — 멱등 키 없는 쓰기 명령을 이 행보다 먼저 들이지 않는다. | 미배정 — S2-3 `UpdateProfile`(`Idempotency-Key` 필수) 전 | 11 plan 에 담당 행을 두거나 S2-3 범위로 정한다. kernel 계약 버전 게이트 대상이다. 판정: `Idempotency-Key` 재사용 시험 |
| 10-8 | **(2026-12-12 닫힘 — 아래 `닫힌 항목`)** OAuth 임시 쿠키 이름(운영 `__Secure-oauth`·개발 `oauth`, `docs/design/features/10-identity.md:456`)의 설정 키가 01 §8 에 없다 — usecase 는 `oauthCookieName: string` 으로만 받는다. | S2-3 — 조립 전 | `COOKIE_SECURE` 에서 파생하거나 새 키를 01 §8·`fields.ts`·`.env.example` 에 함께 둔다. 판정: 조립 시험이 두 환경의 이름을 단언 |
| 10-9 | `GET /api/me` 응답 `Me.writeLocked` 의 출처가 guestbook `GetWriteLockState`(`docs/design/features/10-identity.md:762`, S3)다. S2-2 는 응답 처리기(`apps/api/src/compose/identity-routes.ts` 의 `handleGetMe`)가 `writeLocked: false` 고정값을 붙이는 쪽으로 정했다(2026-12-09). 남은 것은 S3 가 이 고정값을 `GetWriteLockState` 호출로 바꾸는 일이다. (2026-12-12: 같은 고정값이 한 곳 더 있다 — `PUT /api/me/profile` 의 `Idempotent` 인코더(`identity-routes.ts` 의 `profile` 조립 안 `encode`)가 응답 `{ me }` 에 `writeLocked: false` 를 싣고, 그 응답을 `request_key` 에 저장한다. 24시간 안의 같은 키 재요청은 저장 시점의 값을 그대로 돌려주므로 잠금이 바뀐 뒤에도 옛 값이 나갈 수 있다.) | S3 — guestbook `GetWriteLockState` 를 만드는 행, 그 조립 전 | 처리기의 `false` 고정값과 프로필 응답 인코더의 `false` 고정값을 둘 다 `GetWriteLockState` 결과로 교체한다. 판정: 쓰기 잠금 상태에서 `GET /api/me` 와 `PUT /api/me/profile` 이 `writeLocked: true` 를 돌려주는 시험. 재생 응답이 저장 시점 값을 돌려주는 점은 그 행이 정한다(저장 전에 값을 떼어 내거나, 재생 때 다시 채운다) |
| 10-10 | **(2026-12-07 닫힘 — 아래 `닫힌 항목`)** 서술 불일치 — `docs/design/11-implementation-plan.md:124` 는 "S1 이 이미 닫은 것: kernel(…`UnitOfWork`·`ActorContext`…)" 이라 적었지만 `UnitOfWork` 는 `@pf/db` 에 있고 `ActorContext` 는 어디에도 없다. | 미배정 — S3(guestbook 이 행위자를 받을 때) 전 | 124행을 코드에 맞게 고치거나 S3 가 `ActorContext` 를 만든다. 판정: 문서와 코드가 같은 위치를 말한다 |
| 10-11 | `pf_gateway_ro` 에 `identity.session` 만 `SELECT` 가 있는데(`packages/db/roles.json`, `docs/design/10-security.md:278-280` 요약도 같다) `ResolveSession`/`SessionLookup` 은 `user_account` 도 읽는다(`modules/identity/src/port/session-lookup.ts`, `docs/design/features/10-identity.md:635`). gateway 가 세션을 해석하게 되면 권한 부족으로 실패한다. (`roles.json` 의 identity 3표와 `audit-writer.test.ts` 의 identity 마이그레이션 적용은 2026-12-01 닫힘 — 아래 `닫힌 항목`.) | gateway 가 `ResolveSession`·`SessionLookup` 을 처음 부르는 행 — 그 전 | gateway 에 `user_account` `SELECT` 를 더하고 10-security 요약과 맞추거나, gateway 가 읽는 열을 `session` 으로 한정하도록 포트를 가른다. 판정: gateway 역할로 세션 해석 질의가 통과하는 역할별 권한 통합 시험 |
| 10-12 | **(2026-12-07 닫힘 — 아래 `닫힌 항목`)** `request_key.response_body` 의 Drizzle 매핑이 내장 `jsonb` 다(`modules/identity/src/adapter/postgres/schema.ts` 의 `requestKey.responseBody`(편집 전 54행)). 설치된 drizzle-orm 0.45.4 의 `jsonb` 는 값을 `JSON.stringify` 하고(`node_modules/drizzle-orm/pg-core/columns/jsonb.js:21-22`) Bun.SQL 이 다시 직렬화해 행에 객체 대신 JSON 문자열이 저장된다 — events 모듈에서 이미 겪어 [DV-034](../deviation-log.md) 가 "이후 jsonb 열은 같은 래퍼를 쓴다" 고 정했다. 지금은 이 열을 쓰는 코드가 0이라 드러나지 않고 지키는 시험도 없다(영향분석 판단 — 이중 직렬화는 실제 Postgres 에서 재현하지 못했다). | S2-5 또는 S2-3 — 이 열에 처음 쓰는 구현(`request_key` 저장)을 쓰기 전 | `schema.ts` 의 그 열을 `modules/events/src/adapter/postgres/schema.ts` 의 `jsonbObject`(customType, 객체를 그대로 드라이버에 넘김)와 같은 모양으로 바꾼다 — SQL·저널은 바뀌지 않는다. 판정: Drizzle 로 객체를 쓰고 `jsonb_typeof(response_body)` 가 `'object'` 인 통합 시험 |
| 10-13 | **(2026-12-07 닫힘 — 아래 `닫힌 항목`)** `TokenGenerator.newOpaque(bytes)` 가 포트에 없다(설계 `docs/design/features/10-identity.md:246`·`:864` 에는 있다) — 중복이던 미사용 스텁(adapter/crypto/token-generator.ts — 지운 파일)과 함께 지웠고 소비자가 없다(2026-12-01 0단계 게이트 Q3). | S2-3 — OAuth state 를 만드는 코드를 쓰기 전 | 포트·`NodeTokenGenerator`·`modules/identity/test/support/sequence-token-generator.ts` 에 `newOpaque` 를 함께 들인다. 판정: OAuth state 발급 시험이 `newOpaque` 를 통해 불투명 값을 받는다 |
| 10-14 | **(2026-12-07 닫힘 — 아래 `닫힌 항목`)** `ActorFactory.build` 시험의 빈칸이다(DV-044 의 "시험으로 고정" 칸과 같은 내용). `actor-factory.test.ts` 는 네 분기의 `kind`·`instanceof` 와 일반 사용자 경로의 키·`sessionId`·`githubId`·`displayName`·`isAdmin` 만 단언한다. 단언이 없는 곳: ① 팩토리가 만드는 `userId`(일반 사용자 경로에서 세션 id 로 오염돼도 통과 — 시험은 `actorKey.id()` 만 본다) ② 관리자 경로의 키·`userId`·`githubId`·`displayName` ③ 익명 경로의 키·`sessionId`(공용 세션이 `userId` 가 있는 로그인 세션이라 익명 시험이 현실에 없는 조합을 쓴다) ④ "키 일치" 가 `kind()`·`id()` 비교라 `equals` 를 보지 않는다 — `ValueObject.equals` 는 `constructor` 까지 비교하므로(`packages/kernel/src/domain.ts`) `ActorKey` 중복 정의가 되살아나도 `typecheck` 만 막고 `bun test` 는 통과한다. 코드 결함이 아니라 시험의 빈칸이다. 지금 안 한 이유: 이 변경의 범위가 `isAdmin` 구조 변경(DV-044)이었고, `ActorFactory` 를 부르는 쪽(`ResolveSession` 연결)이 아직 없으며, 사용자가 후속으로 남기기로 했다. 근거: 이번 런의 저장소 밖 복사본 변이 실행에서 ①~③ 의 오염 변이가 `actor-factory.test.ts` 를 통과했다(스크립트·결과는 저장소에 없다) | 미배정 — S2-4 `RequireAdmin`(`actor.isAdmin` 으로 판정하므로 관리자 경로 단언이 그 전제다)과 `Actor.canEdit`(`actor.userId` 로 작성자를 판정하므로 ① 이 그 전제다) 중 먼저 착수하는 쪽 전. `canEdit` 는 `11-implementation-plan.md` 에 담당 행이 없고(코드 스텁에만 S2-4 표기), S2-4 행은 `AdminPolicy`·`RequireAdmin` 만 말한다 | 일반 사용자·관리자 경로를 `instanceof UserActor`·`instanceof AdminActor` 로 좁혀 `userId`·`githubId`·`displayName`·`actorKey.value`·`sessionId`·`isAdmin` 을 리터럴로 단언한다. 익명 시험은 `userId: null` 세션(`sessionOf()`)을 쓴다. "키 일치" 는 `a.actorKey.equals(session.actorKey())` 로 바꾼다. `Actor.canEdit` 를 구현하는 행은 이 단언을 먼저 채운다. 판정: 저장소 밖 복사본에서 `userId`·관리자 키·익명 키 오염 변이가 `bun test` 에서 빨강이 되고, `ActorKey` 중복 정의를 되살린 변이도 `typecheck` 없이 `bun test` 로 잡힌다 |

## TD-11 — `@pf/protocol` format 검증기의 서버 측 등록

출처는 DV-047(2026-12-07 `/check` 5차 리뷰)이다. 검증기 우선순위 결함은 고쳤으나, **서버 프로세스가 그 검증기를 아예 로드하지 않는** 상태는 남아 있다.

| # | 무엇 / 왜 지금 안 했나 | 누가 · 언제까지 | 닫는 방법 / 완료 판정 |
|---|---|---|---|
| 11-1 | **(2026-12-11 닫힘 — 아래 `닫힌 항목`)** `apps/api`·`apps/worker` 는 `@pf/protocol` 을 `import type` 으로만 쓴다(`apps/api/src/compose/routes.ts:4`, `apps/worker/src/compose/routes.ts:4`) — 런타임에 지워져 `formats.ts` 가 평가되지 않는다. 서버가 protocol 스키마(`t` 가 아니라 TypeBox 스키마)를 요청 검증에 쓰는 행이 생기면, 그 행이 `@pf/protocol` 을 런타임 임포트해야 계약의 `uuid`·`date-time`(UTC `Z` 만)이 등록된다. 지금은 protocol 스키마를 요청 검증에 쓰는 라우트가 0이라 드러나지 않았고, 우선순위 결함 자체는 `format-precedence.test.ts` 가 서브프로세스에서 Elysia 라우트까지 고정한다 | 미배정 — protocol 스키마를 요청 검증에 처음 쓰는 라우트 행 · 그 행 착수 전 | 그 행이 `@pf/protocol` 을 런타임 임포트(또는 `registerFormats()` 같은 명시 호출)하고, **`apps/api` 의 실제 앱 조립**(`createApiApp`)에서 오프셋 `date-time` 본문이 400 `validation_failed` 로 거절되는 시험을 둔다. 판정: 그 시험이 서버의 `@pf/protocol` 런타임 임포트(`apps/api/src/compose/guards.ts` 의 `isUuid`)를 지우면 빨강 |
| 11-2 | `formats.ts` 가 `FormatRegistry` 전역을 덮어쓰므로 Elysia 의 `t.Date()`·`t.DateString()` 도 UTC `Z` 만 받는다. 지금 `apps`·`modules` 에 그 사용이 0건이라 영향이 없다 | 쿼리·본문에서 오프셋 시각을 받는 라우트를 만드는 행 · 그 전 | 계약 03 의 UTC 규칙대로 둘지(권장 — 클라이언트가 UTC 로 보낸다), 라우트별로 느슨한 형식을 따로 정의할지 정한다. 판정: 그 라우트의 시각 형식 시험 |

## TD-12 — 기술부채 정리 런(2026-12-07)이 남긴 잔여

TD-10 5건(10-3·10-10·10-12·10-13·10-14)을 닫으면서 **알게 됐지만 이번 런의 범위가 아니라 닫지 않은 것**의 모음이다. 근거는 이번 런의 리뷰 14회·변이 시험·복사본 재현이고, 스크립트·원시 결과가 저장소에 있는 것은 `spikes/drizzle-kit-node-load/`(README·`results/`) 뿐이다 — 나머지 수치는 이번 런 실측(근거: gitignore 된 `.pipeline-dev/`·저장소 밖 임시 디렉토리, 저장소에 없음)이다.

| # | 무엇 / 왜 지금 안 했나 | 누가 · 언제까지 | 닫는 방법 / 완료 판정 |
|---|---|---|---|
| 12-1 | **`packages/db` 통합 시험이 `--randomize` 로 실패한다.** 파일 안의 시나리오 시험(권한 적용 G4·UoW·마이그레이션 ⑦ 등)이 앞 시험이 만든 상태에 기대는 순서 의존이다. 변경 전(HEAD) 사본에서도 같은 무작위 순서로 3건 실패해 이번 변경 탓이 아니다. 기본 순서로는 111 pass / 0 fail 이라 CI 는 영향이 없다 | **미배정** · 통합 시험을 무작위 순서로 돌리려 할 때(또는 시험을 더 늘리기 전) | 시나리오를 독립 시험으로 쪼개거나 의존을 `describe` 순서로 명시하고 무작위 순서 사용 금지를 시험 규약에 적는다. 판정: 통합 시험이 `--randomize` 로 3회 연속 0 fail, 또는 금지가 규약에 적혀 있다 |
| 12-2 | **스파이크의 SQL 추출기는 알려진 한계가 있다**(`spikes/drizzle-kit-node-load/README.md` 「알려진 한계」). 조용히 지나가는 것: 마스킹된 영역 안의 DDL(`DO $$…$$`·`EXECUTE '…'`·함수 본문), 스캔 밖에서 정의된 도메인 타입, 닫히지 않은 문자열 리터럴, 한 `ALTER` 안 action 순서. 부정확해질 수 있는 것: 접두 매칭(이름에 공백·점), 닫는 `)` 누락. 지금은 마이그레이션이 파일 하나뿐이고 스파이크가 CI 에 연결돼 있지 않으며 14회 리뷰 동안 제품 코드 결함이 나오지 않아, 이 SQL 형태들을 더 지원하지 않기로 했다 | **미배정** · 마이그레이션이 늘어나는 S3(inbox·outbox 의 `jsonb` 열, TD-9 9-1) 착수 전 | SQL 을 정규식으로 읽는 방식을 접고 **실제 DB 의 `information_schema`/`pg_attribute`** 로 최종 열 형식을 대조한다(손으로 쓴 마이그레이션이라 drizzle-kit 스냅샷 `meta/*_snapshot.json` 이 없어 스냅샷 방식은 불가 — 확인함). 판정: 마이그레이션 둘 이상과 열 형식 변경이 있는 시나리오에서 `schema.ts` 와 DB 의 최종 열 형식이 같다는 통합 시험 |
| 12-3 | **모듈별 `drizzle.config.ts`·`db:generate` 스크립트가 없다.** ADR-052 결정 7 이 `db:generate` 를 모듈별 설정으로 돌린다고 하지만 지금은 마이그레이션을 손으로 쓰고, 스파이크는 임시 설정으로 Node 에서 스키마를 읽을 수 있음만 보였다(drizzle-kit 0.31.11, Node 25.1.0·16.20.2) | **미배정** · 첫 모듈이 `db:generate` 로 마이그레이션을 만들기 전 | 모듈마다 `drizzle.config.ts` 를 두고 루트 `db:generate` 를 배선한다(TD-8 8-5 의 저널 형식 ↔ Biome 충돌과 함께 본다). 판정: 생성 직후 `bun run check` 초록이고 `columns-entry.test.ts` 의 허용 목록을 지키는 스키마로 SQL 이 생성된다 |
| 12-4 | **Windows 에서 스파이크를 돌려 보지 못했다.** `run.ts`·`mutate.ts` 의 시그널 정리(Windows 의 `SIGTERM` 은 의미가 다르다)·`NODE_BINS` 구분자(`;`)·경로, 그리고 pid 가 같은 pid 네임스페이스에서만 유일하다는 점(WSL↔Windows 가 폴더를 공유하면 충돌 가능). 이 저장소는 Windows 를 Bun 선택의 결정적 근거로 삼는다 | **미배정** · Windows 호스트가 생길 때 | Windows 에서 `bun run.ts`·`bun mutate.ts` 를 돌리고 시그널 거동·경로를 확인해 README 단서를 실측으로 바꾼다. 판정: 두 스크립트가 Windows 에서 종료 0 이고 중단 시 잔재가 없다 |
| 12-5 | **(2026-12-09 일부 준비 — `pg_dump`·`@swc/core` 몫은 `docs/design/02-dev-environment.md` §3 에 적었다. `gitleaks` 는 남는다)** **호스트 도구가 없어 못 도는 시험이 있다.** `gitleaks` 가 없으면 `test:secret-scan` 이 `Executable not found` 로 실패하고, `pg_dump` 가 없으면 덤프 시험 2건(`session.test.ts` 의 「토큰 원문은 DB 와 덤프 어디에도 없다」·`field-cipher-dump.test.ts`)이 실패한다. 이번 런은 컨테이너의 `pg_dump` 를 `PF_PG_DUMP` 래퍼로 연결해 통과시켰고 `gitleaks` 는 못 돌렸다. CI 는 도구가 있어 영향이 없다 | **미배정** · 새 개발 호스트를 준비할 때 | `docs/domains/` 의 개발 환경 문서에 `gitleaks`·`pg_dump`(또는 `PF_PG_DUMP` 래퍼) 준비를 적는다. 판정: 새 호스트에서 `bun run test:secret-scan` 과 `bun run test:integration` 이 도구 오류 없이 돈다 |
| 12-6 | **`jsonbObject` 는 객체 본문만 담는다**(값 형식 `Record<string, unknown>`). 배열·문자열은 저장되지만 숫자는 드라이버 오류다. 설계상 멱등 저장 대상(`request_key.response_body`)은 명령이 돌려주는 단일 뷰 객체(`11-guestbook-write` §600)라 지금은 맞다 | **S2-5**·S3 — 배열·스칼라 본문을 돌려주는 명령을 멱등 대상으로 들일 때 | 본문을 `{ body: … }` 로 감싸거나 열 형식을 넓힌다. 판정: 그 명령의 응답을 `request_key` 에 저장·재생하는 통합 시험 |
| 12-7 | **`usesBuiltinJsonb` 정적 가드는 우발적 사용만 막는다.** `jsonb` 를 변수에 담아 호출·`pg["jsonb"](…)`·`export { jsonb } from …`·내장이 아닌 `customType` 의 `dataType: () => "jsonb"` 같은 의도적 우회는 못 잡는다. 그 경우는 L3 시험(`request-key-jsonb.test.ts` 의 `jsonb_typeof`)이 잡는다 | **미배정** · 모듈 스키마가 늘어 우발적이지 않은 우회가 나오기 시작할 때 | 가드를 AST 기반(식별자 해석)으로 바꾸거나 `drizzle-orm/pg-core` 의 `jsonb` 임포트 자체를 금지한다. 판정: 위 우회 입력들이 가드 시험에서 FAIL |
| 12-8 | **스켈레톤 파일에 `biome-ignore lint/correctness/noUnusedPrivateClassMembers` 가 남아 있다**(처음 10개 파일 16곳 — `apps/api/src/compose/guards.ts` 7곳, identity 9곳. **2026-12-11 S2-5 기준 `guards.ts` 는 0건**이고 `modules/identity/src` 의 `oauth-state-codec.ts`·`github-client.ts`·`begin-github-login.ts`·`complete-github-login.ts`·`logout.ts`·`revoke-sessions.ts`·`update-profile.ts` 7파일에 1곳씩, 합 7곳이다). 본문이 아직 없는 S2 스켈레톤의 private 필드를 구현 행이 쓰도록 남긴 것이다 | 해당 스켈레톤을 구현하는 **S2-2~S2-6** 각 행 · 그 구현을 쓸 때 | 필드를 쓰게 되면 Biome 이 쓸모없는 ignore 를 경고하므로 그때 주석을 지운다. 판정: 해당 파일에서 `biome-ignore noUnusedPrivateClassMembers` 가 0건이고 `bun run lint` 가 경고 없이 통과 |
| 12-10 | **날짜가 붙은 교육 문서 `docs/teaching/project-guide-20261201.md` 의 일부 서술이 이번 런으로 낡았다**(CLI 동기·내장 `jsonb`). 스냅샷이라 본문은 두고 12-07 닫힘 주석만 달았다 | **미배정** · 다음 교육 문서(6단계) 갱신 때 | 새 교육 문서를 만들거나 승격본을 갱신한다. 판정: 새 문서가 닫힌 10-3·10-12 를 반영한다 |
| 12-11 | **닫힌 항목 표에 "커밋(해시는 커밋 후 기입)" 칸이 남아 있다**(이번 런이 닫은 5행은 해시를 채웠다. 남은 행은 아래 닫힌 항목 표에서 `grep` 으로 찾는다). 이전 런들이 닫으면서 해시를 나중에 채우기로 한 것이고, 해시가 비면 닫힘의 근거 커밋을 되짚을 수 없다 | **미배정** · 다음에 이 문서를 고칠 때 | 각 행의 날짜·요약으로 `git log --oneline` 에서 커밋을 찾아 칸을 채운다(병합 커밋·스쿼시는 PR 번호도 적는다). 이 문서의 TD-13 닫힘 행과 TD-12 12-9 는 해시를 채웠다. 판정: `grep -cE "기입\)? .$" docs/domains/tech-debt.md` 가 0 (행 끝 칸만 세므로 이 서술 자신은 세지 않는다. 표 칸 안이라 `\|` 를 쓰지 않는 패턴으로 했다) |

**근거**: 이번 런의 `/check` 리뷰 14회 · [`deviation-log.md`](../deviation-log.md) DV-047 · `spikes/drizzle-kit-node-load/README.md`.

## TD-13 — `Actor.canEdit`·`AdminPolicy` 구현(2026-12-08)이 남긴 잔여

출처는 브랜치 `fix/actor-can-edit-ownership` 의 `/check` 리뷰다(범위 `87e8367..37b5e07`, 등급 high, 직전 리뷰 🟡 2건은 반영 확인됨). 🔴 는 없었고, 아래는 지금 닫지 않은 것이다(13-2·13-5·13-6·13-7 은 2026-12-09 에 닫혀 닫힌 항목 표로 옮겼고, 13-8 은 ①③ 만 닫혀 그 행들도 닫힌 항목 표에 있다). `canEdit`·`AdminPolicy.isAdmin` 의 프로덕션 호출부는 0곳이라 어느 것도 아직 동작에 닿지 않는다. 근거는 gitignore 된 리뷰 산출물이 아니라 코드와 `docs/design/` 대조이며, 줄 번호 대신 심볼로 적었다.

| # | 무엇 / 왜 지금 안 했나 | 누가 · 언제까지 | 닫는 방법 / 완료 판정 |
|---|---|---|---|
| 13-1 | **관리자 본인 글 수정 불가 규칙이 설계 문서와 어긋나는데 편차로 기록되지 않았다.** `Actor.canEdit` 는 `isAdmin` 이면 항상 `false` 이고 시험(`policies.test.ts` 의 시험 「S2-4 Actor.canEdit 은 일반 유저의 본인 글에서만 true 다」)이 이를 고정한다. 반면 `docs/design/features/11-guestbook-write.md` 의 `canEdit` 정의는 "`actor.kind==='user'` 이고 작성자 일치이고 `status==='visible'`" 이며 `AdminActor.kind` 는 `"user"` 라 문서대로면 본인 글에서 `true` 다. `docs/design/03-api-contract.md` 는 "로그인 사용자 본인 글일 때만 true" 라 관리자 본인 글이 `false` 라는 근거를 주지 않는다. `deviation-log.md` 의 `canEdit` 관련 편차는 DV-044(상속 구조)뿐이다. 사용자가 AC-006 을 근거로 "관리자는 수정 불가"를 정했으나 AC-006 원문은 저장소에서 찾지 못했다. 코드가 틀린 것이 아니라 어느 쪽이 정본인지 확정하지 않은 것이다 | 미배정(`canEdit` 호출부 `EntryPolicy`·응답 `canEdit` 계산을 만드는 S3·S6 행) · 그 행 착수 전 | 결정을 `deviation-log.md` 에 DV 로 남기고 `11-guestbook-write.md` 의 `canEdit` 정의와 `10-identity.md` 의 `canEdit` 서술을 맞춘다. 관리자 본인 글 수정을 허용하기로 하면 `Actor.canEdit` 의 `isAdmin` 줄과 그 시험 단언을 함께 바꾼다. 판정: 문서 세 곳과 코드·시험이 같은 규칙을 말하고, 관리자 본인 글의 응답 `isMine`·`canEdit` 조합을 단언하는 시험이 있다 |
| 13-3 | **기반 `Actor.canEdit` 의 가드가 겹치고 판정이 두 곳에 나뉜다.** 기반은 `UserActor` 에게 작성자 확인 없이 `true` 를 낸다(기반 메서드를 임의 id 로 직접 호출하면 `true`). `isAdmin` 가드는 `AdminActor` 가 `instanceof UserActor` 가 아니라서 그 다음 줄에서도 `false` 가 되므로 중복이고, `UserActor.canEdit` 안의 `if (sp === false)` 는 죽은 줄이 아니다 — 기반이 `null` 인자를 거르고 `false` 를 내면 이 줄이 받아 `authorUserId.value` 로 가지 못하게 막는 유일한 방어선이다(지우면 `Actor` 타입으로 든 `UserActor` 에 `canEdit(null)` 이 `TypeError`). 또 `UserActor.canEdit` 의 인자는 `UserId` 로 좁혀져 `Actor` 타입 호출부(`UserId \| null`)와 계약이 다르다. 호출부가 0곳이라 영향이 없어 이번엔 구조를 바꾸지 않았다 | 미배정 · `canEdit` 호출부를 만드는 행 착수 전(13-1 과 함께) | 기반을 `return false` 로 두고 소유권 판정을 `UserActor.canEdit` 한 곳으로 모으되, 그때 `null` 책임(기반이 거를지, `UserActor` 가 인자 `UserId \| null` 로 받아 직접 거를지)과 인자 타입을 함께 정한다. 판정: 기반 `canEdit` 를 직접 호출해도 `true` 가 나오지 않고, 기존 `canEdit` 시험 전부 초록이며, `Actor` 타입으로 든 `UserActor` 의 `canEdit(null)` 이 `false` 라는 단언(`policies.test.ts`)이 유지된다 |
| 13-4 | **`UserActor`·`AdminActor` 가 `userId`·`githubId`·`displayName` 3필드와 생성자 대입을 똑같이 가진다.** `UserActorFields` 가 이미 있다. DV-044 가 `AdminActor extends UserActor` 를 금지하고 `RequireAdmin` 이 `instanceof UserActor` 로 가르지 않게 한 취지는 지켜야 하나, 둘 사이에 `Actor` 를 잇는 추상 중간 클래스(예: `LoggedInActor`)를 두면 그 취지를 해치지 않는다 | 미배정 · 로그인 행위자 필드가 늘어날 때(예: 필드 추가·`RequireAdmin` 구현 시) | 중간 추상 클래스로 3필드를 모은다. 판정: 필드 정의가 한 곳이고 `actor.test.ts` 의 `AdminActor instanceof UserActor === false` 단언이 그대로 통과 |
| 13-8 | **시험 정비 하나가 남았다**(① 시험 분리·③ 픽스처 날짜는 2026-12-09 에 했고 닫힌 항목 표의 `TD-13 13-8 ①`·`TD-13 13-8 ③` 행에 있다). ② `ActorFactory` → `AdminPolicy` → `Actor` 연결(관리자 판정 후 `isAdmin=true` 전달)을 시험이 `build(..., true)` 리터럴로 건너뛴다. | S2-4(`AdminPolicy` 조립 행) | 조립 행이 `AdminPolicy` 로 `isAdmin` 을 정해 `ActorFactory` 로 넘기는 시험을 둔다. 판정: `AdminPolicy` 를 거쳐 관리자 행위자가 만들어지는 시험이 있음 |

---

## TD-14 — S2-2(`GET /api/me`)가 남긴 잔여 (2026-12-09)

출처는 S2-2 런의 리뷰·영향분석이다. 🔴·🟡 는 이번 사이클에 닫았고(10-4·10-5·10-9 는 TD-10 참조), 아래는 닫지 않은 🟢 다. 근거 산출물은 gitignore 된 `.pipeline-dev/` 에만 있어 사실만 옮긴다.

| # | 무엇 / 왜 지금 안 했나 | 누가 · 언제까지 | 닫는 방법 / 완료 판정 |
|---|---|---|---|
| 14-1 | **스위트 C5 의 마지막 갱신이 정착하지 않는다.** 시험 스위트 C5 가 마지막 갱신 호출의 완료를 기다리지 않는다. 지금 실패는 없다. **(2026-12-14 수정 반영 — 미커밋·열림)** `session-guard-scenarios.ts` C5 가 `later` 요청 뒤에 `await env.settleTouch(sessionIdOf(first), laterAt)` 로 그 갱신을 기다린다(직접 작성 H 블록). L2(`guards.test.ts`·`identity-routes.test.ts`) 55 통과·0 실패, `bun run lint`·`tsc -b` 초록. **L3(`test:integration`)는 이번에 돌리지 못했다.** **한계 — 완료 판정(갱신 지연 변이에서 빨강)을 L2 에서는 충족할 수 없다:** 복사본(저장소 밖 임시 디렉토리, 저장소에 없음)에서 인메모리 저장소 `touchIfStale` 에 50ms 지연을 주고 대기 줄을 넣고 뺀 쌍을 비교했다. 갱신 전부를 지연시키면(대기 줄 있음·없음 모두) 기존 `touchedAt` 대기가 `Bun.sleep(0)` 이라 C5·A11·A16·A13 4건이 같은 목록으로 빨개져 새 줄을 검증하지 못한다. `later` 갱신만 지연시키면(대기 줄 있음·없음 모두) 55 통과로 구분되지 않는다 — C5 가 `later` 갱신의 결과를 단언하지 않아 대기는 시험 끝에 갱신을 정착시키는 위생 장치일 뿐 L2 에서 관측되지 않는다 | 미배정 · 다음에 `session-guard-scenarios.ts` 를 고칠 때 | 스위트가 정착을 기다리게 한다(3줄 안팎 — 반영됨). **(2026-12-14 결정 — (나))** 대기 뒤에 `later` 갱신 반영을 단언한다. (가) 위생 장치로 닫기는 대기 줄을 지켜 주는 시험이 없어 택하지 않았다. 단언은 새 관측 장치 없이 같은 쿠키로 한 번 더 요청해 쿠키가 다시 내려오지 않음을 본다(`const settled = await checkOk(guard, contextFor(cookie)); expect(settled.setCookie).toBeUndefined();`). 복사본 실측(저장소 밖 임시 디렉토리, 저장소에 없음): `later` 갱신을 마이크로태스크 3번 지연시키면 대기 줄이 있을 때 55 통과·없을 때 C5 빨강이라 대기 줄 유무가 처음 구분된다(50ms 지연은 L2 `settleTouch` 가 `Bun.sleep(0)` 이라 줄 유무와 무관하게 빨강). **남은 것: 단언을 시나리오에 추가(사용자 몫, 이후 진행) → L2 변이 재확인 → L3 `test:integration` 에서 같은 단언이 초록인지 확인.** 판정: 위 단언이 있고 마이크로태스크 지연 변이에서 대기 줄을 빼면 C5 빨강, 넣으면 초록 |
| 14-2 | **`__Secure-` 접두 쿠키 이름 + 비 Secure 조합을 설정 검사가 막지 않는다.** `production_cookie_secure` 규칙과 `identitySettings` 는 `__Host-` 접두만 본다(`apps/api/src/config.ts`·`identity-routes.ts`). 계획 범위 밖이었다 | 미배정 · 쿠키 이름 설정을 바꾸는 행. (2026-12-12: S2-3 은 쿠키 이름 설정 키를 새로 만들지 않았다 — OAuth 쿠키 이름은 `COOKIE_SECURE` 에서 파생해 `__Secure-oauth` 는 Secure 일 때만 나온다. 세션 쿠키의 `SESSION_COOKIE_NAME` 은 여전히 `__Secure-` 접두를 검사하지 않으므로 이 행은 열려 있다) | 규칙에 `__Secure-` 를 더하고 시험 1개를 둔다. 판정: 그 조합이 종료 코드 78 로 거부된다 |
| 14-3 | **api 쪽 새 시험 일부는 고치기 전 빨강을 확인하지 않았다**(구현 신고의 미달). 핵심 행동 9개는 되돌림으로 증명했다 | 미배정 · 해당 시험을 건드릴 때 | 대상 시험마다 구현을 되돌려 빨강을 확인한다. 판정: 되돌림 실측 기록 |
| 14-4 | **운영 역할(`pf_api_rw`)로 `/api/me` 를 밟는 L3 시험이 없다.** 통합 시험 `apps/api/test/integration/me.test.ts` 는 시험 DB 의 기본 권한으로 돈다. 역할 시험 `packages/db/test/integration/grants.test.ts` 는 합성 스키마 대상이다 | 미배정 · 역할 시험을 identity 실표로 넓히는 행 | `me.test.ts` 와 같은 경로를 `pf_api_rw` 연결로 돌린다. 판정: 역할 권한 부족이면 빨강 |
| 14-5 | **떠 있는 세션 갱신의 상한이 없다.** `SessionGuard` 는 갱신을 기다리지 않고(`guards.ts` `#touchWithoutWaiting`) 커밋 전까지 `needsTouch` 가 참이라 요청마다 새 갱신을 띄운다. 쓰기 지연이 길면 대기 중인 쓰기 tx 가 요청률 × 지연만큼 늘어 같은 풀을 쓰는 요청 tx 와 경쟁할 수 있다. **추측 — 부하 실측이 없다.** 세션 id 별 진행 중 갱신 집합은 추적기 계열이라 사용자 결정이다 | 미배정 · 부하 시험을 도입할 때 | 부하에서 대기 tx 수를 재고, 필요하면 세션 id 별 1건 제한을 둔다. 판정: 쓰기 지연 주입 시 대기 tx 수가 상한 안 |
| 14-6 | **통합 가드(I1~I6, 스위트 C1~C6)가 사이클 검증 매니페스트 밖이다.** `docs/domains/verification.json` 은 check·arch·`bun test` 만 돌려, 다음 사이클에서 `guards.ts`·`identity-routes.ts` 가 바뀌어도 오케스트레이터 보고서는 통합 가드 없이 통과한다. CI integration 잡이 최종 안전망이다. 매니페스트에 넣으면 `TEST_DATABASE_URL` 이 없는 호스트에서는 `불가` 가 된다 | 미배정 · 재작성 사이클을 다시 돌리기 전 | 매니페스트에 `bun run test:integration` 을 넣을지 정한다(환경 변수 조건 포함). 넣지 않으면 재작성 프롬프트에 통합 시험 재실행을 적는다. 판정: 재작성 사이클 보고서에 통합 시험 결과가 있다 |

---

## TD-15 — S2-3 결함 수정 런이 남긴 잔여 (2026-12-12)

출처는 S2-3 결함 수정 런(returnTo 정화기 고정점 검사·콜백 GitHub 호출 마감·`Idempotent` 이름 통로·secret-scan 허용 목록)의 삼중 리뷰·영향분석이다. 체크포인트 B 에서 사용자가 재수정 없이 진행을 골랐고 잔여는 기술부채로 다루기로 했다(ANSWERS Q9·Q10). 근거 산출물은 gitignore 된 `.pipeline-dev/` 에만 있어 사실만 옮긴다. 담당·기한은 기존 행의 관례를 따라 정할 수 있는 것만 적었고 나머지는 미정이다.

| # | 무엇 / 왜 지금 안 했나 | 누가 · 언제까지 | 닫는 방법 / 완료 판정 |
|---|---|---|---|
| 15-1 | **🟡 오리진 검사가 불투명 오리진끼리 같다고 본다 (REVIEW-S3-1).** `identitySettings`(`apps/api/src/compose/identity-routes.ts:135-138`)는 `GITHUB_REDIRECT_URI` 와 `PUBLIC_ORIGIN` 의 `URL.origin` 문자열만 비교한다. 설정 검증(`parse.ts:84`)은 `URL.canParse` 만 보므로 스킴이 빠진 `localhost:8080` 같은 값도 통과하고, 이런 값의 오리진은 `"null"` 이라 두 키가 모두 그렇다면 다른 주소여도 `"null" === "null"` 로 통과한다. `file:`·`data:` 도 오리진이 `"null"` 이다. 리뷰는 정적 추론이고 실행 요청 R1 에서 `"localhost:8080" => origin "null"` 한 값만 확인했다(기본 포트 정규화·끝 `/` 는 미확인). 이번 런 범위에서 사용자가 고치지 않기로 했다 | 미배정 · 기한 미정 (설정 검증을 다시 만지는 첫 행) | 콜백 오리진이 `"null"` 이면 불일치로 보고 종료 코드 78 을 낸다(3줄 안팎). `apps/api/test/identity-routes.test.ts` 의 A5 사례 루프가 `GITHUB_REDIRECT_URI` 만 바꾸므로 사례마다 `PUBLIC_ORIGIN` 도 받게 넓혀 `{ PUBLIC_ORIGIN: "localhost:8080", GITHUB_REDIRECT_URI: "localhost:3001/api/auth/github/callback" }` 를 더한다. 판정: 그 사례가 78 을 단언하고 고치기 전 코드에서 빨강 **(2026-12-21 반영 — 미커밋·열림: 커밋 후 닫힌 항목 표로 옮긴다)** `identity-routes.ts` 가 `callbackOrigin === "null" || callbackOrigin !== publicOrigin` 이면 78 을 낸다(구현 파일 수정은 직접 작성(H) 블록으로 표기돼 있다). A5 에 `{ PUBLIC_ORIGIN: "localhost:8080", GITHUB_REDIRECT_URI: "localhost:3001/…" }` 사례(직접 작성 H 블록)를 더했다. **실측**: 구현만 `git stash` 로 되돌리면 A5 가 빨강, 복원하면 초록. `identity-routes`·`login-policies`·`idempotent` 시험 81 통과·0 실패(1 todo), `bun run lint` 초록. `tsc -b --noEmit` 은 출력이 비어 있어 통과로 읽었으나 종료 코드는 보지 않았다. **빈칸 해소(2026-12-21)**: 이번 수정이 지웠던 스킴 있는 불일치 두 사례(`http://127.0.0.1:8080`·`http://localhost:3001`)를 A5 에 되살렸다(사례는 덮어쓸 키만 적는 `overrides` 로 바꿨고 AI 수정 주석을 남겼다). 되살린 뒤 시험 3개 파일 82 통과·0 실패, `tsc -b --noEmit` 종료 코드 0, lint 초록, 구현만 되돌리면 A5 빨강(복원하면 초록). |
| 15-2 | **오리진 검사의 주석·오류 메시지가 실제 이유와 어긋난다 (REVIEW-S3-2).** `identity-routes.ts:134`·`:141` 은 오리진이 다르면 "상태 쿠키가 콜백에 실리지 않는다"고 쓴다. 쿠키는 포트로 격리되지 않고(RFC 6265 §8.5) Secure 가 아닌 쿠키는 스킴으로도 격리되지 않는다. 포트·스킴만 다른 설정에서 78 을 내는 동작은 단일 오리진 설계(`docs/design/10-security.md:113`)와 맞지만 운영자는 실제와 다른 원인을 읽는다 | 15-1 과 같은 행 (같은 블록이라 함께 고친다) | 주석을 "모든 접근은 PUBLIC_ORIGIN 한 출처로 들어온다 — 호스트가 다르면 상태 쿠키가 콜백에 실리지 않고, 포트·스킴이 달라도 프록시·Origin 검사와 어긋난다"로, 메시지 뒤 절을 "— 단일 오리진 설계라 콜백도 같은 오리진이어야 한다"로 바꾼다(메시지에는 키 이름만 싣는다). 판정: 두 문자열이 단일 오리진 근거를 말한다 **(2026-12-21 반영 — 미커밋·열림, 15-1 과 같은 커밋)** 주석을 "모든 접근은 PUBLIC_ORIGIN 한 출처로 들어온다 …" 로, 메시지 뒤 절을 "— 단일 오리진 설계라 콜백도 같은 오리진이어야 한다" 로 바꿨다(메시지에 키 이름만). 시험은 메시지 문구를 단언하지 않는다. 시험 파일의 중복 주석은 이미 지워졌다(구현 파일 쪽이 정본). |
| 15-3 | **Z3 의 실패 증명 기록이 없다 (REVIEW-S3-3).** `apps/api/test/guards.test.ts:589-593`(Z3)에 대해 구현 산출물은 "`allows` 를 뒤집는 변형으로는 안 빨개진다"며 증명을 남기지 않았다. 계획의 다른 변형(`guards.ts:365-367` 의 throw 삭제)은 손으로 따라가면 `ctx.actor.kind` 의 TypeError 로 메시지가 달라져 Z3 가 빨강이 된다 — 리뷰의 정적 추론이고 실행하지 않았다 | 미배정 · 다음에 `guards.ts` 의 `DenyAll`·`guards.test.ts` 를 고칠 때 | `guards.ts:365-367` 을 임시로 지워 Z3 가 빨강이 되는지 확인하고 되돌린다. 시험 코드는 바꾸지 않는다. 판정: 되돌림 실측 결과 한 줄이 구현 산출물의 `회귀 가드` 절에 있다 **(2026-12-21 실측 — 미커밋·시험 코드 변경 없음)** `guards.ts` 의 `authorization` 가드에서 `ctx.actor === undefined` throw 블록을 임시로 지우고 `guards.test.ts` 를 돌렸다: Z3 만 빨강(기대 부분문자열 `세션 가드 뒤에서만`, 실제 메시지 `undefined is not an object (evaluating 'ctx.actor.kind')`), 나머지 36 통과. 복원 뒤 37 통과·0 실패, `guards.ts` 는 변경 없음. 기록 위치 규칙의 "구현 산출물 `회귀 가드` 절" 은 저장소에 없어 이 칸에 적었다. **완료 판정 충족 — 닫을 수 있다(커밋 뒤 닫힌 항목 표로).** |
| 15-4 | **kernel 시험의 실패 경로 `has(MARKER)` 단언이 `size === 0` 과 중복이다 (REVIEW-S1-2).** `packages/kernel/test/idempotent.test.ts:216-217` 에서 `size` 가 0 이면 `has(MARKER)` 는 항상 거짓이라 `:217` 만 빨개지는 변이가 없다. 같은 tx 가 본문에 전달된다는 성질은 정상 경로 `:145` 가 고정한다. 결함은 아니다 | 미배정 · 이 시험 파일을 다시 고칠 때 | `:217` 위에 "size 0 이 이미 보장한다 — 의도 문서용" 주석을 한 줄 두거나 `:217` 을 지운다. 판정: 판별이 `:145` 에 있다는 점이 코드에서 읽힌다 **(2026-12-21 반영 — 미커밋·열림)** `idempotent.test.ts:217` 의 단언을 **지우지 않고 주석 처리**하고 직접 작성(H) 주석을 달았다. 판정("판별이 `:145` 에 있다는 점이 코드에서 읽힌다")은 충족하나 죽은 코드가 남는다 — 주석 처리된 `expect` 를 지울지는 사용자 몫이다. **2026-12-21 보정**: 주석 처리돼 있던 `expect` 를 지워 죽은 코드를 없앴다(직접 작성(H) 주석은 유지하고 `AI 수정(15-4)` 주석을 남겼다). 파일 시험 통과. |
| 15-5 | **역슬래시 거부 표본이 위험하지 않은 변형만 시험한다 (REVIEW-S2-1).** `modules/identity/test/unit/login-policies.test.ts:26` 의 `"/.\\evil.com"` 은 값이 역슬래시 하나인 `/.\evil.com` 이고 `/evil.com`(같은 출처)으로 풀린다. 다른 출처로 새는 값은 역슬래시 둘인 `/.\\evil.com`(값 기준)이다. 고정점 규칙은 둘 다 막지만 시험은 위험한 쪽을 고정하지 않는다. 풀림은 정적 추적이고 실행 요청 1 로만 확인됐다 | 미배정 · 정화기 시험을 다시 고칠 때 | 그 줄을 `["/.\\\\evil.com"]` 로 바꾸거나 두 줄을 둔다. 판정: 정화기를 "pathname 이 `//` 로 시작하는지만 보는" 식으로 바꾸는 변이가 이 시험에서 빨강 **(2026-12-21 반영 — 미커밋·열림)** `login-policies.test.ts` 에 값 기준 역슬래시 2개 표본 `"/.\\\\evil.com"` 을 더하고 기존 1개 표본은 남겼다(`AI 수정(15-5)` 주석). **변이 실측**: 고정점 검사를 `return raw;` 로 바꾸면 이 표본을 포함해 8개가 빨강, 복원하면 전부 통과. 판정에 적힌 변이("pathname 이 `//` 로 시작하는지만 보는 식")는 만들지 않았다 — 위 변이는 그보다 거칠어서 이 표본이 고정점 검사에 의존함을 보일 뿐 그 구체적 변이를 증명하지는 않는다. |
| 15-6 | **가×700 표본이 바이트 상한을 판별하지 못한다 (REVIEW-S2-2).** `login-policies.test.ts:28` 의 `"/" + "가".repeat(700)` 는 `MAX_BYTES` 검사(`modules/identity/src/service/return-to-sanitizer.ts:23`)를 UTF-16 길이 비교로 되돌려도 고정점 검사에서 거부돼 통과한다. 고정점을 통과하는 값은 ASCII 뿐이라 바이트 수와 길이가 같아, 바이트 상한이 출력을 바꾸는 입력은 없다. 동작은 옳고 시험이 가드로 오인될 뿐이다 | 15-5 와 같은 행 | 그 줄 위에 "고정점 검사(비ASCII는 인코딩된다)에서도 거부된다 — 바이트 상한 자체의 가드는 아니다" 주석을 한 줄 둔다. 판정: 주석이 있다 **(2026-12-21 반영 — 미커밋·열림)** 직접 작성(H) 주석을 가×700 줄 바로 위로 옮겼다(`AI 수정(15-6)` 주석, 문구 그대로). 판정("그 줄 위에 주석") 충족. |
| 15-7 | **`GithubClient` 포트 주석이 호출자 계약으로 적혀 있지 않다 (IMPACT-3).** 어댑터가 호출당 10초 상한을 없애고 받은 신호를 그대로 쓰게 됐다(ANSWERS Q6-A, 재심하지 않는다). 포트 주석(`modules/identity/src/port/github-client.ts:2`)은 "신호는 호출자(콜백 usecase)의 마감 하나다"라고 지금의 호출자만 설명한다. 마감 없는 신호를 넘기는 다음 호출자는 Bun 의 연결 한도 말고는 끊기지 않는다 | 미배정 · 다음에 identity 포트·어댑터를 고칠 때, 또는 두 번째 호출자(S2-4 관리자 기능·프로필 재동기화 작업)를 만들기 전 | 주석을 "구현은 시간 제한을 걸지 않는다 — 호출자는 마감이 걸린 신호를 넘겨야 한다"로 바꾼다. 어댑터에 상한을 되살리는 일은 Q6 재심이라 이 행에 담지 않는다. 판정: 새 호출자가 마감 있는 신호를 넘긴다는 점이 포트 주석에서 읽힌다 **(2026-12-21 반영 — 미커밋·열림)** `github-client.ts` 상단에 직접 작성(H) 주석 3줄(자체 시간 상한 없음·마감 없는 신호의 결과·현재 호출자)을 더했다. 기존 2행의 둘째 문장("두 호출이 같은 신호를 나눠 쓴다")은 새 주석과 겹쳐 지웠다. |
| 15-8 | **pg_dump "불가" 선언이 과장돼 있다 (IMPACT-5).** 계획·BRIEF 는 session 덤프·pg_dump 센티널 시험 2건(`session.test.ts` S2-1, `field-cipher-dump.test.ts`)을 "Windows 에 pg_dump 가 없어 불가"로 선언했지만 `docs/design/02-dev-environment.md:110` 에는 `PF_PG_DUMP` 를 WSL docker 호출로 지정해 통과한 기록이 있다. 두 시험은 이번 변경이 건드리지 않은 경로라 이번 미검증 위험은 사실상 없다. 다만 "기존 상태라 늘 실패한다"는 문장이 다음 런으로 옮겨지고 있다. 이미지 pull 이 생길 수 있어 이번 런은 돌리지 않았다 — 실행은 사용자 판단이다 | 미배정 · 다음 통합 시험(V6) 실행 때 | 다음 V6 실행부터 `02-dev-environment.md` §3 의 `PF_PG_DUMP`(Git Bash 면 `MSYS_NO_PATHCONV=1`)를 붙여 돌린다. 불가 선언은 "닫을 수 있음 — 처방 02-dev-environment §3" 으로 좁혀 적는다. 판정: 두 시험이 `PF_PG_DUMP` 지정으로 통과한 실행 기록 |

---

## 닫힌 항목

| ID | 요약 | 상태 | 닫은 날짜 | 커밋 |
|---|---|---|---|---|
| TD-1 (P1) | `check-purity` 를 정규식에서 swc AST 로 교체 (DV-008). 완료 판정 (a)~(e) 충족 | 닫힘 | 2026-11-17 | S1-5b 커밋 `01d9a78` |
| TD-2 D-1~D-4 | D-1(a) 수치를 참고값(재현 불가)·커밋된 근거로, D-2 "표현할 수 없다"·"확정" 제거, D-3 규모 시험 삭제로 소멸, D-4 주석 정정 | 닫힘 | 2026-11-17 | S1-5b 커밋 `01d9a78` |
| TD-3 m-1~m-3 | AST 전환으로 소멸(m-2 는 양성 시험 6종이 고치기 전 엔진에서 빨강) | 닫힘 (소멸) | 2026-11-17 | S1-5b 커밋 `01d9a78` |
| TD-5 | `bun test` 의 `.env` 자동 로드 — 루트 `bunfig.toml` 최상위 `env = false` + 대조군을 가진 시험(`scripts/bunfig-env.test.ts`). 부작용: 루트의 모든 bun 명령이 `.env` 를 안 읽는다(S1-4 `db:migrate`·S1-7 `dev`·`db:seed`·`worker <cmd>` 는 `--env-file`) | 닫힘 | 2026-11-18 | S1-3 커밋 `9331e04` |
| TD-6 (`@pf/*` 행) | 실저장소 `@pf/*` 워크스페이스 해석 — `workspace:*` 선언 유무로 세 도구가 통과/실패함을 실측(실패 증명 포함) | 닫힘 | 2026-11-18 | S1-3 커밋 `9331e04` |
| TD-7 7-3 | 소비 패키지의 `workspace:*` 선언 규약 — `01-repository-structure.md` §2 에 한 줄 | 닫힘 | 2026-11-18 | S1-3 커밋 `9331e04` |
| TD-7 7-2 | `ValueObject` 주석에 "`Date`·`Instant` 필드도 `equals` 를 덮어쓴다" 한 줄(`packages/kernel/src/domain.ts`) — 코드 동작 변경 없음 | 닫힘 | 2026-11-18 | 커밋(해시는 커밋 후 기입) |
| TD-7 7-11 | `check-purity` 의 `B2-time-random` 규칙 목록에 `Temporal.Now` 를 더함 — 양성 시험 7종(호출·참조·`?.`·`["Now"]`·`globalThis`·줄바꿈)이 고치기 전 엔진에서 빨강, `01` §5 B2 칸 갱신. `Temporal` 전역 존재는 Bun 1.4.2 호스트에서 이번 런 실측(근거: gitignore 된 `.pipeline-dev/` 산출물, 저장소에 없음) — 판정 근거는 정적 시험이다 | 닫힘 | 2026-11-18 | 커밋(해시는 커밋 후 기입) |
| TD-7 7-1 | `SystemClock`·`UuidV7Generator` — W2 가 `packages/infra/src/system/` 에 만들고(S1-8 몫으로 흡수, ANSWERS 0단계 Q3) S1-7 이 `apps/*/src/compose/boot.ts` 에서 꽂음. 시험 `packages/infra/test/system.test.ts` | 닫힘 | 2026-11-26 | 커밋(해시는 커밋 후 기입) |
| TD-7 7-5 (S1-11 몫) | 로그 `err.kind` 를 `DomainError`/`InfraError`/그 밖으로 판별(`AppError.kind` 를 읽지 않음) — 시험 `modules/observability/test/logger.test.ts`(kernel 클래스 전수, `kind` 읽기로 약화하면 빨강) | 닫힘 | 2026-11-26 | 커밋(해시는 커밋 후 기입) |
| TD-7 7-5 (S1-18 몫) | 계약 DTO 의 판별은 `code` — `modules/events-contract` 의 `ContractErrorDto { code; message; traceId }` 와 골든 `modules/events-contract/golden/contract-error.v1.json`(`kind`·`name` 없음). 시험 `modules/events-contract/test/errors.test.ts` 가 골든의 키 집합을 단언하고, 골든이 바뀌면 `check:contract-version` 이 버전 상승을 요구한다 | 닫힘 (7-5 전체 닫힘) | 2026-11-27 | 커밋(해시는 커밋 후 기입) |
| TD-6 B14 SQL 절 | `scripts/check-migration-isolation.ts` — 모듈 마이그레이션 SQL 의 타 모듈 스키마 참조를 `MS-foreign-schema` 로 실패시킨다(DV-005 의 SQL 절). 시험 `scripts/check-migration-isolation.test.ts`(픽스처 `scripts/fixtures/migration-isolation/` + 실저장소) | 닫힘 | 2026-11-27 | 커밋(해시는 커밋 후 기입) |
| TD-8 8-3 | `DbPool.stats()`·`close(deadlineMs: number)`(필수 인자, 호출부 전수 갱신)·`ping(pool, timeoutMs)` — 시험 `packages/db/test/pool-lifecycle.test.ts`·`packages/infra/test/lifecycle/` | 닫힘 | 2026-11-26 | 커밋(해시는 커밋 후 기입) |
| TD-8 8-9 | `scripts/run-as.ts` 가 역할별 주소를 `DATABASE_URL` 로 매핑(다른 역할 주소는 자식 환경에서 제거) — 시험 `scripts/run-as.test.ts` | 닫힘 | 2026-11-26 | 커밋(해시는 커밋 후 기입) |
| TD-8 8-1 (재시도·직렬화 분류) | `TxOptions.retryOnSerialization`(기본 꺼짐) — 40001·40P01 이면 롤백 → 20~50ms 지터 → `fn` 재실행 최대 2회(`fn` 최대 3번), 한도 초과 `TransientError`. 시험 `packages/db/test/integration/unit-of-work.test.ts`(R1~R8)·`packages/db/test/retry-policy.test.ts` | 닫힘 | 2026-11-30 | S2-1 선행 커밋(해시는 커밋 후 기입) |
| TD-8 8-4 (시퀀스·함수·기본 권한·`check:roles`) | `roles.json` 선택 키 `sequences`·`functions`, 스키마별 시퀀스·루틴 일괄 회수, 전역 `ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC`, `scripts/check-roles.ts`(`check:roles`, CI 잡 `roles`). 시험 `packages/db/test/grants.test.ts`·`packages/db/test/validation.test.ts`·`packages/db/test/integration/grants.test.ts`(G1~G4)·`scripts/check-roles.test.ts` | 닫힘 | 2026-11-30 | S2-1 선행 커밋(해시는 커밋 후 기입) |
| TD-8 8-4 (`identity` 표 `roles.json` 항목) | `roles.json` 에 `identity.user_account`·`session`·`request_key` 를 더함(api·worker 는 SELECT/INSERT/UPDATE/DELETE, gateway 는 `session` SELECT — 10-security §5.1 행렬). `check:roles` 위반 0, CI `roles`·`integration` 녹색 | 닫힘 | 2026-12-01 | PR #11 (`936ee19`) |
| TD-10 10-1 (S2-1 몫) | 쓰기 포트 메서드를 `insert` → `add` 로 개명하고(DV-040) `Sha256TokenHasher` 가 `Bun.CryptoHasher.hash` 정적 호출을 쓴다. 두 파일을 가진 상태로 CI `arch` 녹색. S2-3 의 HMAC 몫은 열림 | 닫힘 (일부) | 2026-12-01 | PR #10 (`fa4fde1`) |
| TD-10 10-2 | **(2026-12-01 번복 — 포트 첫 인자 `tx`, usecase 가 시도·호출마다 `uow.run`. ANSWERS 체크포인트 A Q1, DV-042)** `IssueAnonymousSession` 의 충돌 재시도를 UoW 밖 단문으로 두어 tx 를 망치지 않는다(`add`·`touchIfStale` 은 tx 인자 없음 — 병합 때 S2-1 시그니처 채택). 시험 `issue-anonymous-session.test.ts` 「충돌 재시도는 한 번뿐」(token_hash·id 충돌 각각 둘째 시도 성공, 두 번 연속 충돌은 `PermanentError`) | 닫힘 | 2026-12-01 | PR #10 (`fa4fde1`) |
| TD-10 10-4 (정책 검증 몫) | `SessionPolicy.create` 가 1 미만·비정수·`NaN`·무한대를 `ValidationError` 로 거부. 시험 `session-policy.test.ts` 가 0·-1·1.5·NaN·∞ 를 단언. 조립이 `Err` 를 올리는 몫은 열림 | 닫힘 (일부) | 2026-12-01 | PR #10 (`fa4fde1`) |
| TD-10 10-11 (`roles.json`·적용 모듈 몫) | `roles.json` 의 identity 3표와 `audit-writer.test.ts` 가 events·identity 마이그레이션을 함께 적용 — 병합 CI 에서 `integration` 이 `schema "identity" does not exist` 로 실패한 것을 이 고침으로 닫았다. gateway 의 `user_account` 권한은 열림 | 닫힘 (일부) | 2026-12-01 | PR #11 (`936ee19`) |
| TD-8 8-8 | `infra/compose/init/01-roles.sh` 가 `roles.json` 의 역할과 `pf_migrator` 를 만든다 — 완료 판정(빈 compose → init → `db:migrate` 종료 0)을 WSL2·Docker(postgres:18-alpine)에서 실측: postgres healthy, init 로그 `역할 생성 완료(pf_api_rw pf_worker_rw pf_gateway_ro pf_migrator)`, `db:migrate` 종료 0(재실행도 0). 같은 환경에서 `bun run dev` → api readyz·healthz 200, worker healthz 200(readyz 는 설계대로 404), postgres 정지 시 api readyz 503·healthz 200, SIGTERM → `shutdown start`(grace 25 s) → readiness·http·modules·dbPool·config 역순 정지 → 종료 0, `bun run test:integration` 64 pass | 닫힘 | 2026-11-27 | 확인 대상 커밋 `0146a99` (문서 갱신은 후속 커밋) |
| TD-4 H-1~H-6 | S1-6 이 넘겨받은 CI 사실. CI 첫 실행 통과(PR #1, 12잡) + 의도적 위반 PR #2(`arch` 빨강: `B4-deep-module`·`B13-impl-module`)·변조 PR #3(`migration-immutable` 빨강) 로 실증. 위반 PR 은 병합하지 않고 닫았다 | 닫힘 | 2026-11-28 | 문서 PR(`docs/close-td4-ci-proof`) |
| TD-6 (`port-kinds.json`·`cqrs-exceptions.json` 형식) | 첫 실모듈 `modules/identity` 가 선언 둘을 만들고 표 없는 보조 포트 형식을 `kind: "none"`(tables 없음 — 있으면 `B3-declaration`)으로 확정. `scripts/check-cqrs.ts` 수정, 시험 `scripts/check-cqrs.test.ts`(`none` 허용·`none`+tables 위반·양방향 통과·identity 형 방향·선언 파일 부재)는 구현 전 엔진에서 7건 빨강. 한계: `none` 이 표를 건드리는지는 선언만으로 못 잡는다 — 어댑터 스키마 대조(TD-6 첫 행)가 닫는다 | 닫힘 | 2026-11-30 | S2-1 경계 ①~③ 커밋(해시는 커밋 후 기입) |
| TD-7 7-8 | `CommandHandler`·`QueryHandler` 구분 — 결론: B3 는 인터페이스가 아니라 `modules/*/src/usecase/{command,query}/` 디렉토리와 임포트한 포트의 kind 로 구분한다. `QueryHandler` → `CommandHandler` 대입이 `tsc` 를 통과함을 임시 파일로 실측(종료 0, 파일은 삭제). 브랜드 필드는 더하지 않는다(한계로 기록). 양성 시험 `scripts/check-cqrs.test.ts` 의 `kind none 과 usecase 방향 (S2-1 identity 형)` | 닫힘 (한계 기록) | 2026-11-30 | S2-1 경계 ①~③ 커밋(해시는 커밋 후 기입) |
| TD-6 B3 어댑터 스키마 대조 · TD-10 10-6 | `scripts/check-cqrs.ts` 규칙 `B3-adapter-table`(DV-043) — 포트 항목의 선택 필드 `adapters` 로 어댑터↔포트를 선언하고, 어댑터가 `schema.ts` 에서 임포트한 표를 그 어댑터를 적은 포트들 `tables` 의 합집합과 파일 단위로 대조한다. 어느 `adapters` 에도 없는 파일의 표 임포트(미선언)·`none` 포트의 어댑터(10-6)·선언 밖 표는 위반이고 구문 분석·표 선언 해석 실패는 조용히 넘기지 않는다. 한계: 판정 단위는 파일 · `schema.ts` 직접 임포트만(전이·재수출·원시 SQL·동적 임포트·`implements` 는 못 봄) · 선언했지만 안 건드린 표와 연산 방향은 안 봄 · `port-kinds.json` 이 있는 모듈만. 시험 `scripts/check-cqrs.test.ts`(어댑터 표 대조 13건 — 분기마다 끄면 빨강)·`scripts/arch.test.ts`(T1 기대 3줄·T2·T7)·픽스처 3건, 실저장소 `bun run arch` 위반 0·`cqrs 어댑터 표` 2 | 닫힘 | 2026-12-01 | a859f5a |
| TD-8 8-1 (연결 오류 분류 몫) | `@pf/db` 의 `classifyDbError` 와 UoW 오류 사상이 연결 불가·끊김·시간 초과(57014·55P03·25P03·57P05)를 `TransientError` 로 분류하고 그 밖은 `PermanentError` 로 둔다. identity `PgSessionRepository` 가 드라이버 오류를 `cause` 없이 사상한다. 시험 `packages/db/test/retry-policy.test.ts`·`packages/db/test/integration/unit-of-work.test.ts`(연결 거부·끊김·57014). 지표·느린 tx 로그·`TxOptions.name` 은 열림. 한계: COMMIT 도중 끊김은 서버가 커밋했을 수 있는데도 `TransientError`(retryable)로 나간다 — 멱등 키 없는 쓰기를 클라이언트가 다시 보내면 두 번 적용될 수 있고, 방어는 TD-10 10-7(CM-02 멱등 장치)이다(리뷰 m-2) | 닫힘 (일부) | 2026-12-01 | a859f5a |
| TD-8 8-1 (느린 tx `warn`·`TxOptions.name`·계측 호출 경로 몫) | `TxOptions.name`(지표 레이블 `usecase`·로그 `usecase` 값, 생략 시 `unnamed`)과 `PostgresUnitOfWork` 의 선택 셋째 인자 `TxObservers { log?, metrics? }`(구조적 타입, `@pf/db` 가 modules 를 임포트하지 않는다 — B7). run 전체(재시도 대기 포함, 단조 시계)가 1000ms 를 **넘으면**(정확히 1000 은 아님, 순수 함수 `isSlowTx`) `warn` `느린 트랜잭션`(`usecase`·`outcome`·`duration_ms`·`attempts` — SQL·파라미터·오류 메시지 없음), 재시도 직전마다 `retried(reason)`, 트랜잭션을 시도한 run 마다 정확히 한 번 `finished(usecase, outcome, seconds)`. `createApiPorts` 가 `log` 를 꽂고 identity usecase 둘이 `identity.issue_anonymous_session`·`identity.touch_session` 을 넘긴다. 시험 `packages/db/test/integration/unit-of-work.test.ts` 「관측자」(V-1~V-4)·`packages/db/test/slow-tx-policy.test.ts`(경계를 `>=` 로 바꾸면 빨강). 열림: 지표 노출은 8-11 · `metrics` 는 받는 구현이 없어 실환경 배선은 시험하지 못했다 | 닫힘 (일부) | 2026-12-01 | PR #15 스쿼시 `785bb00` |
| TD-8 8-10 | UoW catch 가 cause 고리에서 드라이버 출신 오류(`DrizzleQueryError`·문자열 `errno`·`ERR_POSTGRES_` 접두 code·깊이 한도(5) 초과로 못 본 `Error`)를 만나면 `TransientError`·`PermanentError` 에 `cause` 를 싣지 않고 `details.sqlstate`·`clientCode` 만 싣는다(재시도 소진 `TransientError` 포함). 일반 예외·장애 주입은 바인드 값이 없어 `cause` 를 유지한다. 감사·이벤트 어댑터 소스는 그대로이고 UoW 한 곳이 둘 다 막는다(Q2 (B)). 시험: UoW(`S1`~`S3` — 센티널을 바인드로 실은 22P02, 감싼 예외, 깊이 한도), `modules/events/test/integration/audit-writer.test.ts`(23514)·`packages/infra/test/integration/postgres-event-transport.test.ts`(22P02) — 메시지·`details`·`Bun.inspect`·`stack` 에 센티널 없음, 고치기 전에는 빨강. 한계: 완료 판정의 "요청 경로 로그 출력" 은 요청 오류 로그(16 §6.6)가 아직 조립되지 않아 오류 표면 단언으로 갈음했다 · UoW 밖에서 `cause` 를 싣는 `ping.ts`·`migrations.ts`·`db-pool-component.ts` 는 바인드된 사용자 값이 없어 범위 밖 · 진단 정보는 줄었다(SQL 문·제약명이 사라지고 SQLSTATE 만 남는다 — 제약명이 필요해지면 `PostgresError.constraint` 만 골라 싣는 것이 다음 단계) | 닫힘 | 2026-12-01 | PR #15 스쿼시 `785bb00` |
| TD-10 10-3 | `CliCommand.run` 이 `number \| Promise<number>` 를 돌려주고 `runCli` 가 `async` 로 기다린다. `main.ts` 가 `await` 한다. 시험 `apps/worker/test/worker.test.ts` 「비동기 명령의 종료 코드와 출력을 기다린다」 — `run` 을 기다리지 않고 종료 코드를 돌려주는 변이는 이 시험이 빨강으로 잡는다(`main.ts` 의 `await` 누락은 `tsc` 가 막는다 — `exitCode` 에 Promise 를 못 넣는다). 실명령 등록은 S2-6 | 닫힘 | 2026-12-07 | e67663d |
| TD-10 10-10 | `docs/design/11-implementation-plan.md` S2 착수 정리의 "S1 이 이미 닫은 것" 에서 `ActorContext`(코드 어디에도 없음)를 빼고 `UnitOfWork` 를 `@pf/db` 몫으로 옮겨 적었다. `ActorContext` 를 만드는 쪽은 택하지 않았다 — 필요해지는 S3 가 정한다 | 닫힘 | 2026-12-07 | d8d45dc |
| TD-10 10-12 | identity `request_key.response_body` 를 `@pf/db/columns` 의 `jsonbObject`(객체를 그대로 드라이버에 넘기는 customType, events 에 있던 것을 올려 두 모듈이 함께 쓴다)로 바꿨다. 별도 진입점인 이유: `@pf/db` 인덱스는 `bun-sql` 드라이버를 끌어와 Node 로 열리지 않아, Node 로 `schema.ts` 를 읽을 수 있는 `db:generate` 의 길을 막는다(리뷰 4차 — 가드 시험 `packages/db/test/columns-entry.test.ts`(`arch` 는 이 임포트를 판정하지 않는다 — dependency-cruiser 실측 `rules` 없음, B4 는 `modules/*/src/` 를 향한 간선만 보므로 이 시험이 유일한 방어다) — 모든 모듈 스키마(디렉토리 관례로 자동 발견)가 `@pf/db/columns`·`drizzle-orm` 밖을 임포트하지 않음을 정적으로 단언하고(Bun 파서로 부수 효과·동적 import·`require`·재수출을 본다), drizzle 내장 `jsonb()` 호출·별칭 임포트·네임스페이스 호출도 금지한다(우발적 사용만 막는다 — 변수에 담아 부르는 식의 의도적 우회는 못 잡고, 그것은 L3 시험이 잡는다. 허용 목록이 `drizzle-orm/pg-core*` 를 허용하므로 L3 시험만이 DV-034 재발을 잡던 틈을 닫았다). 이번 런 실측(`spikes/drizzle-kit-node-load/` — 재실행 스크립트·`results/` 원시 결과·`ENV.md`, ADR-050): 실제 `drizzle-kit` 0.31.11 이 Node 25.1.0 과 Node 16.20.2 모두에서 두 모듈 스키마를 읽어 SQL 을 생성했고(`request_key.response_body`·`audit_log.detail` 은 `jsonb` — 생성 SQL 의 열 정의가 커밋된 마이그레이션에도 같은 모양으로 있는지 스크립트가 판정하고 원문·생성 SQL 을 `results/` 에 남긴다), 스키마가 옛 `@pf/db` 인덱스를 임포트하면 같은 명령이 `Cannot find module 'bun'` 으로 실패했다. 스파이크의 SQL 추출기는 시작 시 `selfCheck`(64케이스)로 자신을 점검하고, `bun mutate.ts` 가 변이 34종을 모두 막는지 재현한다(`results/mutation-*.txt`). 알려진 한계(마스킹된 영역 안의 DDL — `DO $$…$$`·`EXECUTE '…'`·함수 본문 — 과 스캔 밖에서 정의된 도메인 타입은 조용히 지나감 등)는 스파이크 README 에 있고 S3 에서 마이그레이션이 늘 때 스냅샷·실제 DB 로 다시 설계한다. 한계: 모듈별 `drizzle.config.ts`·`db:generate` 스크립트 자체는 아직 없어 그 배선은 시험하지 못했다. `drizzle-kit` 은 스키마 로드에 실패해도 종료 코드 0 을 내므로 스크립트가 출력 문구로 판정한다. 또 `jsonbObject` 의 값 형식이 `Record<string, unknown>` 이라 `request_key.response_body` 는 **객체 본문만** 담는다 — 설계상 멱등 저장 대상은 명령이 돌려주는 단일 뷰 객체(`11-guestbook-write` §600)라 맞지만, 배열·스칼라 본문을 돌려주는 명령이 멱등 대상이 되면 `{ body: … }` 로 감싸거나 열 형식을 넓혀야 한다 — S2-5·S3 에서 그런 명령을 들일 때 확인) SQL·저널은 불변. 통합 시험 `modules/identity/test/integration/request-key-jsonb.test.ts` 가 실제 Postgres 18 에서 `jsonb_typeof(response_body)='object'` 를 단언하고, 내장 `jsonb` 로 되돌리면 `Received: "string"` 으로 빨강이다(이번 런 실측 — 일회용 컨테이너, 스크립트는 저장소에 없다) | 닫힘 | 2026-12-07 | 5fe7366 · 근거 스파이크 93725cc |
| TD-10 10-13 | `TokenGenerator.newOpaque(bytes)` 를 포트·`NodeTokenGenerator`(`bytes` 가 1 이상의 정수가 아니면 `PermanentError`)·`SequenceTokenGenerator` 에 들였다. 시험 `crypto-adapters.test.ts`(길이·왕복·1000개 비중복·잘못된 인자 5종·상한 초과). 상한 65536 바이트는 Web Crypto 규격의 `getRandomValues` 한도와 맞춘 정책 값이다(Bun 1.4.5 는 이를 넘겨도 던지지 않아 직접 검사한다 — 리뷰 실측). 소비자(OAuth state 발급)는 S2-3 | 닫힘 | 2026-12-07 | d4d4d39 |
| TD-10 10-14 | 직접 작성(H) 시험을 건드리지 않고 `modules/identity/test/unit/actor-factory-guard.test.ts` 를 더했다 — ①~③ 일반 사용자·관리자·익명(`userId: null` 세션)의 키·`userId`·`sessionId`·`githubId`·`displayName` 리터럴 단언, ④ `actorKey.equals(session.actorKey())`. 변이 실측: 관리자 경로의 `userId` 를 세션 id 로, 키를 `forSession` 으로 오염시키면 새 시험이 빨강이고 원본 시험은 통과한다. 변이 5종을 실행해 확인했다 — 관리자 `userId`·관리자 키 오염은 새 시험만 빨강(원본 통과), 사용자 `displayName`·익명 키 오염은 새 시험이 빨강(앞의 것은 원본 「필드 전달」도 빨강), `ActorKey` 중복 정의(`Session.actorKey()` 가 중복 클래스를 씀)는 새 시험 2건만 빨강(원본 통과). 변이는 작업 트리에서 하고 되돌렸다 | 닫힘 | 2026-12-07 | 67d7fb9 |
| TD-13 13-5 | `Actor.canEdit`·`AdminPolicy.isAdmin`·`ActorFactory.build` 의 본문에서 쓰는 인자에서 `_` 접두어를 뗐다(타입·호출부 그대로). `bun run lint`·`tsc -b` 초록 | 닫힘 | 2026-12-09 | `af76ce4` (H) · 스쿼시 `e0d6032` (#21) |
| TD-13 13-6 | `policies.test.ts` 에 값만 같은 새 `UserId`(기준 값을 `asActor.userId.value` 에서 꺼내 만든다)는 `true`, 대소문자만 다른 값(`toUpperCase()`)은 `false` 라는 단언을 더했다. 기준 값에 소문자 글자가 하나 이상 있다는 전제 단언을 함께 두고, 기준 값의 앞·뒤에 글자를 덧붙인 값·앞뒤에 공백을 붙인 값·빈 값은 `false` 라는 단언도 더했다. 변이 실측: `canEdit` 비교를 참조 비교·대소문자 무시 비교·첫 글자만 비교·접두·접미·포함·`trim` 비교로 바꾸면 각각 시험 1건 빨강 | 닫힘 | 2026-12-09 | `c4e48bc` (A) · 스쿼시 `e0d6032` (#21) |
| TD-13 13-7 | `AdminPolicy` 생성자가 `new Set<bigint>(adminIds)` 로 복사한다. 시험은 자기 `Set` 을 쓰는 독립 시험(원본에 `add(6n)` 해도 `isAdmin` 불변). 변이 실측: 복사를 빼면 1건 빨강 | 닫힘 | 2026-12-09 | `af76ce4` (H) · 스쿼시 `e0d6032` (#21) |
| TD-13 13-8 ① | `policies.test.ts` 의 S2-4 시험 하나에 섞여 있던 `canEdit`·`AdminPolicy` 판정·방어적 복사 세 주제를 시험 셋으로 나눴다(제목이 각 규칙을 말한다). 기존 단언은 하나도 지우지 않았고, 방어적 복사 시험은 모듈 공용 `Set` 대신 자기 `Set` 을 쓴다. 실측: 기반 null 가드 제거·`AdminPolicy` 복사 제거 변이가 각각 해당 시험 1건만 빨강, `--randomize` 순서 3종도 초록 | 닫힘 (일부 — ② 열림) | 2026-12-09 | `c4e48bc` (A) · 스쿼시 `e0d6032` (#21) |
| TD-13 13-8 ③ | `policies.test.ts`·`actor-factory.test.ts` 의 픽스처 날짜 `new Date(2026, 12, …)`(월 인덱스 12 → 2027-01, `TZ` 를 지정하면 UTC 시각도 달랐다(`bun test` 는 지정이 없으면 UTC))를 `Date.UTC(2026, 11, …)` 상수로 바꾸고 `support/builders.ts` 의 `fixtureDates()`(호출마다 새 `Date` — 파일 간 가변 인스턴스 공유 없음)로 모아 두 파일이 같이 쓴다. 실측: `TZ=UTC`·`Asia/Seoul`·`America/Los_Angeles` 세 곳에서 네 상수가 모두 2026-12 이고 `createdAt < lastSeenAt < expiresAt`·TTL 1시간이 유지된다. 새 `builders.test.ts`(값·월 인덱스 11·실행 시간대 변경 시 네 값 모두 같은 UTC 값·선후 관계/간격·인스턴스 독립, 그리고 시간대를 바꾸는 시험이 뒤로 새지 않았는지 보는 `afterAll` 가드) 4건을 더했다 — 변이 실측(UTC 러너): 네 상수 모두 월 12 → 2건 빨강, `createdAt` 만 월 12 → 3건, 상수를 모듈 레벨로 올려 공유 → 1건, `lastSeenAt` +1분 → 3건, 로컬 시간 생성자(`new Date(y, m, …)`)는 네 필드 전부든 `lastSeenAt`·`expiresAt` 하나만이든 1건(시간대 변경 시험이 UTC 러너에서도 잡는다), 시간대 복원을 `delete process.env.TZ` 로 되돌리면(`TZ` 미지정 실행) 1건(`afterAll` 가드). `identity` 단위 시험 `--randomize` 여덟 시간대(UTC·Asia/Seoul·America/Los_Angeles·Pacific/Kiritimati·Pacific/Pago_Pago·Asia/Kolkata·Australia/Lord_Howe·Europe/London) 모두 통과. 같은 패턴이 저장소 `*.ts` 에 더 남아 있지 않다 | 닫힘 | 2026-12-09 | `e4110f0` (H) · `2b4af9c` (A) |
| TD-13 13-2 | 스켈레톤 머리 주석 세 곳(`actor.ts`·`admin-policy.ts`·`policies.test.ts`)을 현재 상태로 고치고 H 이유를 채웠다. `ActorProps` 주석 이동과 H 블록 안 편집(인자 이름·시그니처·null 가드·`ActorFactory` 본문·`AdminPolicy` 생성자의 방어적 복사·시험의 `asActor`/`asOthActor` 별칭)의 저자는 **사용자 확인으로 확정**: 초안은 사용자가 쓰고 로직 확인을 위해 사용자가 직접 고쳤다 — H 로 유지하고 `AI 수정:` 을 달지 않는다. 이번 정리에서 AI 가 넣은 주석·시험 분리·단언만 `AI 수정:` 이며 `Authorship: A` 다 | 닫힘 | 2026-12-09 | `c4e48bc` (A) · 스쿼시 `e0d6032` (#21) |
| TD-12 12-9 | TD-4 H-2 행의 `bun.lock` 줄 번호 참조(밀려서 `lineref-check` 경고)를 지우고 `@swc/core` 본체 1항목과 `@swc/core-*` 플랫폼별 12항목(합 13)으로 심볼 서술했다. 실측: `grep -cE '^    "@swc/core(-[a-z0-9-]+)?": \[' bun.lock` 이 13(본체 1 + 플랫폼 12, 들여쓴 의존 참조는 세지 않는 패턴)임을 확인했고 `bun .claude/scripts/lineref-check.ts` 는 오류 0 · 경고 0 | 닫힘 | 2026-12-09 | `8722d92` (A) |
| TD-10 10-4 (S2-2 몫) | `identitySettings`(`apps/api/src/compose/identity-routes.ts`)가 `SessionPolicy.create` 의 `Err` 를 `ExitCodeError`(`EXIT_CODES.CONFIG`, 종료 코드 78)로 올려 기동을 멈춘다. 메시지에는 키 이름만 싣는다. 시험 `apps/api/test/identity-routes.test.ts` 의 `identitySettings` 절이 TTL 비정상 값을 단언한다. 같은 사이클에 `apiSchema` 교차 규칙 `production_cookie_secure`(`apps/api/src/config.ts`)를 더해 운영에서 개발 쿠키 값(`sid`·`COOKIE_SECURE=false`)·`__Host-` 없는 쿠키·Secure 없는 `__Host-` 쿠키를 각각 거부하고, `apps/api/test/routes.test.ts` 시험 3개가 세 경우를 따로 고정한다 | 닫힘 | 2026-12-09 | 커밋(해시는 커밋 후 기입) |
| TD-10 10-5 (S2-2 몫) | `GetMe` 가 돌려주는 `MeView.userId` 를 문자열(`ctx.userId.value`)로 두고 `githubId`(`bigint`)는 응답에 싣지 않는다(`modules/identity/src/usecase/query/get-me.ts`). 시험 `modules/identity/test/unit/get-me.test.ts`. `ADMIN_GITHUB_IDS` → `AdminPolicy` 변환은 S2-4 몫으로 남는다 — S2-2 는 `AdminPolicy` 를 빈 집합으로 조립하므로(`apps/api/src/compose/identity-routes.ts`) 관리자도 `isAdmin=false` 다 | 닫힘 (일부) | 2026-12-09 | 커밋(해시는 커밋 후 기입) |
| TD-11 11-1 | `apps/api/src/compose/guards.ts` 가 `@pf/protocol` 의 `isUuid` 를 값으로 임포트해 서버 프로세스에 계약 format(`uuid`·`date-time` UTC `Z` 만)이 등록된다. 시험 `apps/api/test/format-registration.test.ts` 가 서브프로세스(`apps/api/test/support/format-probe.ts`)에서 `ApiRoot` 조립을 거쳐 오프셋·공백 `date-time` 은 400 `validation_failed`, `Z` 는 200 임을 단언한다. 판정은 서버의 `@pf/protocol` 런타임 임포트를 지우면 빨강이다. 11-2 는 열린 채다 | 닫힘 | 2026-12-11 | S2-5 커밋(해시는 커밋 후 기입) |
| TD-10 10-1 (S2-3 몫) | `HmacOAuthStateCodec`(`modules/identity/src/adapter/crypto/oauth-state-codec.ts`)가 `crypto.subtle` 의 `importKey`·`sign` 만 쓰고 `.update(` 를 부르지 않는다. 그래서 코덱이 비동기다(`seal`·`open` 이 `Promise` — 포트 `OAuthStateCodec`). 시험 `modules/identity/test/unit/oauth-state-codec.test.ts`. `bun run arch` 위반 0 은 삼중 리뷰의 실행(run-8)에서 확인했다 — Windows 에서는 `SWC_NATIVE_BINDING_CACHE` 지정이 필요하다(`docs/design/02-dev-environment.md` §3) | 닫힘 | 2026-12-12 | 커밋(해시는 커밋 후 기입) |
| TD-10 10-7 | 멱등 장치를 S2-3 이 만들었다(ANSWERS Q3·Q5 (A)). kernel 포트 `IdempotencyStore`(`claim`·`complete`)와 데코레이터 `Idempotent`(`packages/kernel/src/idempotent.ts` — tx 는 구조 타입 `TransactionRunner`, 요청 해시는 호출자가 계산), identity 어댑터 `PgIdempotencyStore`, 조립은 `PUT /api/me/profile`. 시험 `packages/kernel/test/idempotent.test.ts`(대역 6사례)·`modules/identity/test/integration/idempotency-store.test.ts`(L3). kernel 계약 버전은 2.1.0 으로 올리고 `packages/kernel/contract.lock.json` 을 갱신했다. 만료 키 정리(`purgeBefore`)는 포트에 없고 11 plan S6-6 이 맡는다 — 새 TD 행은 만들지 않는다. `Idempotent` 가 실행기에 이름을 넘기지 못해 이 경로의 tx 관측 레이블이 `unnamed` 이던 한계는 결함 수정 런(2026-12-12)이 닫았다 — kernel `TransactionRunner.run` 이 선택 인자 `opts.name` 을 받고 `Idempotent` 가 필수 `name`(조립은 `identity.update_profile`)을 넘긴다(삼중 리뷰 IMPACT-2·REVIEW-S1-1). 이때 kernel 잠금 해시가 바뀌어 최종값은 `b83b5618…`(`packages/kernel/contract.lock.json`, 버전 2.1.0)이다. 재시도 옵션이 러너에 전달되지 않는 점은 열려 있다(DV-056) | 닫힘 | 2026-12-12 | 커밋(해시는 커밋 후 기입) |
| TD-10 10-8 | OAuth 임시 쿠키 이름을 `COOKIE_SECURE` 에서 파생한다 — 참이면 `__Secure-oauth`, 거짓이면 `oauth`(`apps/api/src/compose/identity-routes.ts` `identitySettings`). 새 설정 키는 만들지 않았다. 시험 `apps/api/test/identity-routes.test.ts` 「COOKIE_SECURE 거짓이면 oauth, 참이면 __Secure-oauth 이고 Path 는 /api/auth 다」 | 닫힘 | 2026-12-12 | 커밋(해시는 커밋 후 기입) |
