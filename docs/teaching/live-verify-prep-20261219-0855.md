# 코드 해설 — 로컬 실기 검증 준비 · 스크린샷 · 운영 로그 이슈 등재 (live-verify-prep)

> 기준 커밋: `6c90be8` 위의 미커밋 작업 트리. 블록 해설 항목이 7개(상한)인 이유: 변경이 `scripts/ops-log`·`scripts/verify-local*`·CI 세 갈래에 걸친다.

## TL;DR — 이 변경을 한 문장으로
- 운영(qd)을 건드리지 않고 로컬에서 풀스택 로그인 흐름을 한 명령(`bun run verify:local`)으로 재현·증거화하고, 운영 로그를 마스킹해 GitHub 이슈로 올리는 수동 도구(`bun run ops-log:issues`)와 포트폴리오 스크린샷 재생성(`bun run screenshots`)을 더했다.
- 앱 코드는 `auth-menu.tsx` 의 `error` 분기 3줄만 바꿨다. 나머지는 전부 새 파일이고 앱이 import 하지 않는다(A9 격리).
- 리뷰 3사이클을 돌고도 **3건이 남았다**(아래 "남은 결함"). 사용자가 4번째 재작성 대신 기록하고 진행하기로 했다(A20).

**지금 알아야 할 것 두 가지**
1. `mask.ts` 의 `%FF` 묶음 결함이 열려 있다 — 입력 `code%3D%61%62%63%FF` 는 마스킹도 잔여 검사도 통과해 이슈 본문에 실릴 수 있다. `--apply` 는 gitleaks 8.30.1 이 있어야만 돌아 마지막 방어선이 남아 있다.
2. `verify:local` 은 이전 실행의 `state.json` 이 있고 WSL docker 가 응답하지 않을 때 그 파일을 지울 수 있다. 정상 환경에서는 일어나지 않는다.

## 전체 그림
이 런은 직전 런(`public-site-deploy`)이 만든 "로그인 가능한 최소 공개 사이트"가 **운영에 올리기 전에 로컬에서 최대한 검증되는 상태**를 만드는 일이다. 요구가 넷으로 갈렸다 — ① 로컬 풀스택 검증 도구, ② 스크린샷, ③ 운영 로그 → 이슈 도구, ④ 직전 리뷰 잔여 부채 중 격리 가능한 것(build.yml, auth-menu 3줄).

세 도구는 서로 독립이다.

| 도구 | 진입점 | 하는 일 | 쓰는 쪽 |
|---|---|---|---|
| `verify:local` | `scripts/verify-local.ts` | `preflight → isolation → l1 → l2 → db → stack → live → browser → (images) → teardown` 을 돌려 `.local-verify/report.md` 에 원 명령·원 종료 코드를 남긴다 | 리뷰어(A7) |
| `screenshots` | `scripts/screenshots.ts` | Edge(`channel: "msedge"`)로 화면 3종을 `docs/portfolio/screenshots/` 에 찍는다 | 사람, UI 변경 시 |
| `ops-log:issues` | `scripts/ops-log/main.ts` | 사람이 qd 에서 받아 온 로그 파일 → 마스킹 → 지문으로 묶기 → `gh` 이슈 | 사람, 수동 트리거 |

로컬 스택의 모양은 "Windows bun 프로세스 + Bun 으로 쓴 같은 출처 proxy(`:8080`) + WSL docker 의 **일회용** Postgres(`pf-localverify`, `:55434`)"다(Q1=A). 사람의 dev DB 는 쓰지 않는다. proxy 는 nginx 의 **경로 규칙만** 흉내 내므로(`dev-proxy.ts:1-3`), 보안 헤더·`Secure` 쿠키 같은 운영 판정은 로컬 비대상이고 여전히 L4 몫이다.

## 코드 블록별 해설

### [scripts/ops-log/mask.ts · scan.ts] — `percentDecodeOnce` / `decodeVariants`
- **목적**: 공개 저장소 이슈에 비밀이 나가지 않게 한다. 방어가 서로 다른 실패 방식의 4겹이다 — ① 허용 필드만 싣기(`issue.ts`) ② 마스킹(`mask.ts`) ③ 마스킹과 코드를 공유하지 않는 잔여 검사(`scan.ts`) ④ gitleaks(`--apply` 전제).
- **한 줄 해설**: 인코딩된 값(`%3D`)을 패턴이 보게 하려고 먼저 푼다. `mask.ts:39-47` 은 `%XX` 묶음마다 `decodeURIComponent` 하고 묶음이 깨졌으면 그 묶음만 원문으로 둔다. `scan.ts:66-112` 는 퍼센트·`\u`·base64·16진을 최대 2단계 풀어 키워드-값·엔트로피·자격 URL 규칙으로 본다. 결과는 규칙 **이름만** 돌려준다(값을 돌려주면 이 검사가 새 유출 경로가 된다).
- **수정 포인트**: 열린 결함 — 묶음 안에 비-UTF-8 바이트(`%FF`)가 하나라도 있으면 같은 묶음의 유효한 `%XX` 까지 원문으로 남는다. `mask.ts:42-44` 와 `scan.ts:77-83` 의 `catch` 가 둘 다 `return run`/`return m` 이라 **같은 입력에서 같이 놓친다**(독립 방어선이 못 된 이유). 닫으려면 두 곳의 `catch` 를 "`%XX` 를 하나씩 보고 0x80 미만만 풀기"로 바꾸고, `code%3D%61%62%63%FF` 와 `x%3D%E4%B8` 을 **두 파일의 시험에 모두** 넣는다. 정규식 규칙을 고칠 때는 `RULES` 순서가 의미를 가진다(`mask.ts:9-11`) — 연결 문자열이 토큰·숫자열보다 먼저여야 한다.

### [scripts/ops-log/main.ts] — `plan()` / `runMain()`
- **목적**: 같은 오류를 이슈 하나로 모으고, 재실행·복구 실행이 중복 이슈·중복 댓글을 만들지 않게 한다.
- **한 줄 해설**: 이슈 제목 끝의 `[fp:<12자리>]`(`fpOfTitle`, `:119`)로 같은 오류를 찾는다. 열린 이슈가 있으면 댓글(발생 갱신), 닫힌 이슈만 있으면 새 이슈 + "재발 — 이전 #n". **입력 해시 8자**(`inputHash8`, `:115`)를 본문·댓글의 `<!-- ops-log-input:… -->` 에 심어 같은 입력을 다시 돌리면 건너뛴다. 해시는 파일 이름이 아니라 **내용**의 SHA-256 이다(`:108-117`). `--apply` 는 gitleaks 가 정확히 `EXPECTED_GITLEAKS_VERSION`(8.30.1, `gitleaks.ts:5`)일 때만 돈다(`:233`, 종료 코드 4).
- **수정 포인트**: 등재 조건 기본값은 `main.ts:46-49`(건수 3 이상 또는 치명 1회, 최대 5건, 목록 상한 1000). 목록이 상한에 닿으면 `--apply` 를 거부한다(`:252-259`) — 이슈가 1000건을 넘는 날이 오면 `--list-limit` 으로 올린다. 종료 코드 계약은 파일 머리 주석(`:4-5`). gitleaks 버전을 올릴 때는 `.github/workflows/ci.yml` 의 `GITLEAKS_VERSION` 과 `gitleaks.ts:5` 를 **같이** 바꾼다.

### [scripts/ops-log/fingerprint.ts · policy.ts] — `fingerprintOf` / `selectCandidates`
- **목적**: 비밀 값만 다른 두 줄이 같은 지문이 되게 한다. 입력은 **마스킹을 거친 이벤트뿐**이다.
- **한 줄 해설**: 지문은 앱·수준·정규화한 메시지·상태 코드·오류 코드·오류 종류·정규화한 경로·스택 첫 프레임의 SHA-256 앞 12자(`fingerprint.ts:22-37`). 마스킹이 4자리 이상 숫자를 `<num>` 으로 바꾸므로 정규화가 `<num>` 도 숫자와 같이 본다(`:6`, `:12`, `:18`). 502 와 504 는 조치가 달라 상태 코드를 지문에 싣는다(`:27-28`). `policy.ts` 는 해시 맵 한 번 훑기로 묶고 치명 → 건수 → 지문 순으로 정렬한다.
- **수정 포인트**: 지문 입력을 바꾸면 **기존 이슈와 연결이 끊긴다**(제목의 `[fp:…]` 가 달라진다). 바꿔야 하면 이슈 제목 파싱(`main.ts:119`)과 함께 본다. 후보는 app `error` 와 nginx 5xx 뿐이다(`policy.ts:38-43`).

### [scripts/verify-local.ts] — `reclaim` · `stepPreflight` · `stepTeardown` · `main`
- **목적**: 실패·Ctrl+C·예외에도 띄운 프로세스와 일회용 DB 가 남지 않게 하고, 남은 것은 다음 실행이 회수하게 한다(RT-3).
- **한 줄 해설**: 띄우는 즉시 `state.json` 에 PID·이미지 이름·시각을 적고(`procs.ts:253-271`), `main` 이 단계 루프를 `try/finally` 로 감싸 `stepTeardown` 이 항상 돈다(`:880-906`). 신호 처리기는 같은 정리 등록부를 쓰므로 두 번 돌지 않는다(`:874-878`). 회수 때는 이름이 기록과 같고 시작 시각이 기록 이전인 프로세스만 종료한다(PID 재사용 방어, `procs.ts:207-223`). 정리 조회가 실패하면 "비어 있음"이 아니라 **잔존**으로 접는다(`report.ts:200-207`).
- **수정 포인트**: 열린 결함 두 개가 이 파일에 있다.
  - **`:754-755`** — `ctx.dockerOk` 가 기본값 `false` 인 채로(프로브 전에 예외) `finally` 에 들어오면 docker 를 조회하지 않고 "남은 것 없음"으로 읽어 이전 실행의 `state.json` 을 지운다. 제안: `Ctx.keepState` 를 두고 `reclaim` 이 `reclaimDocker` 실패를 잡아 표시한 뒤 다시 던지게 하며, 삭제 조건을 `report.ts` 의 순수 함수로 빼 시험한다.
  - **`:216`** — `reclaim` 이 docker 프로브(`:231-238`)보다 먼저 `down -v` 를 부른다. 프로브를 앞으로 옮기고 `dockerOk=false` 면 docker 회수만 건너뛴다.
  - 단계를 추가하면 `report.ts:6-17` 의 `STEP_IDS`, `verify-local.ts` 의 `RUNNERS`·`ORDER`, 보고서 렌더 세 곳을 같이 본다.

### [scripts/verify-local/isolation.ts · worktree.ts] — 격리 검사와 신선도 지문
- **목적**: ① "로그인 경로를 안 건드렸다"를 기계로 증명한다(A9). ② 보고서가 **지금 코드의** 결과인지 판별하게 한다(RT-2).
- **한 줄 해설**: 격리는 `git diff -U0 <기준>` 의 **기준 쪽** 줄 범위로 허용 블록을 판정한다(`isolation.ts:25-29`, `:56-61`) — 수정으로 블록이 늘어도 기준 파일의 줄 번호는 밀리지 않는다. `--no-renames` 를 쓰는 이유는 rename 감지가 켜지면 보호 원본의 삭제가 목적지 한 줄로 접혀 사라지기 때문이다(`:92`). 신선도는 HEAD + 제외 경로를 뺀 모든 파일 내용의 해시다(`worktree.ts:37-62`). `bun run verify:local --check-fresh` 가 `신선`/`낡음(HEAD 다름)`/`낡음(작업 트리 다름)` 을 낸다.
- **수정 포인트**: 격리는 **`--base-commit <해시>` 를 줄 때만** 돈다(A15). 기본 기준을 `6c90be8` 로 굳혔다가 squash 병합 뒤 조상이 아니게 되는 문제(IMPACT-1)를 만났기 때문이다. 보호 경로·허용 블록은 `verify-local.ts` 의 `stepIsolation` 쪽 상수에 있다. 지문에서 뺄 경로(보고서·스크린샷 같은 이 도구의 산출물)는 `EXCLUDE`(verify-local)와 `SCREENSHOT_EXCLUDE`(`screenshots.ts:32-39`) — 새 산출물 폴더를 만들면 양쪽에 넣어야 `신선`이 유지된다.

### [scripts/verify-local/images.ts] — `IMAGES_SCRIPT` · `imageProblems`
- **목적**: `--images` 로 `build.yml` 의 이미지 확인 기준(빌드·종료 코드 78·`/healthz`·CSP nonce·우아한 종료)을 WSL docker 로 되풀이한다.
- **한 줄 해설**: 스크립트가 `RESULT <이름> <0|1> <설명>` 줄을 내고 `parseImageResults` 가 읽는다. **기대 결과 9개가 모두 있어야 통과**다(`EXPECTED_IMAGE_IDS`, `:73-83`). 첫 전체 실행에서 여러 줄 스크립트를 `bash -c` 인자로 넘기다 WSL 이 종료 코드 2 로 죽었는데 `RESULT` 한 줄만으로 통과 처리됐다 — 스크립트를 `.local-verify/images.sh` 로 내려 실행하고 빠진 결과도 실패로 세게 고쳤다.
- **수정 포인트**: 검사 항목을 추가하면 스크립트에 `ok`/`ng` 줄을 더하고 **`EXPECTED_IMAGE_IDS` 에도** 넣는다(안 넣으면 빠져도 못 잡는다). `compose-live-config-exit` 는 관측용이라 항상 통과로 센다(`:62`).

### [.github/workflows/build.yml] — `nginx-scan` 잡 분리
- **목적**: nginx 이미지의 Trivy CVE 하나가 앱 이미지(`server`·`web`) 빌드·스모크·스캔을 통째로 건너뛰게 하지 않는다(IMPACT-1, 사용자가 추천과 다르게 A 선택 — A17).
- **한 줄 해설**: nginx 스캔을 `nginx-scan` 잡(`:111`)으로 뺐다. `image` 잡은 `needs: [config-check, nginx-scan]`(`:130`)이지만 `if: !cancelled() && needs.config-check.result == 'success'`(`:131`)라 nginx-scan 이 실패해도 **돈다**. 대신 GHCR 푸시는 `PUSH_ALLOWED` 에 `needs.nginx-scan.result == 'success'` 가 들어가(`:145`) 닫힌다. 스모크는 진입점마다 출력 파일을 따로 두고 실패 시 마지막 30줄을 보여 준다.
- **수정 포인트**: `needs` 에 걸린 잡이 실패하면 기본값은 "하위 잡 건너뜀"이다 — `if` 에 `!cancelled()` 가 있어야 의존이 실패해도 돈다. Trivy 설치 스텝 6줄이 두 잡에 복제돼 있다(REVIEW-3, 기록만). 이 구조의 판정은 CI 첫 실행(L3)에서만 난다 — 로컬 검증은 YAML 파싱까지다.

**나머지 변경(판단 여지가 적어 목록으로)**: `apps/web/src/components/auth-menu.tsx:68-70` `error` 분기에 `notice` 표시 3줄 · `scripts/dev-proxy.ts`(`/healthz`·`/readyz`·`/metrics` 외부 404 = `pf.conf:77`, `/api/` 는 api, 그 밖은 web) · `scripts/screenshots.ts`(`/api/me` 를 고정 응답으로 가로채고 로그인 후 화면의 이름 칸을 가림, `SCENES` `:51-71`) · `.gitignore`·`.dockerignore`(`.local-verify`·`ops-logs` 를 저장소와 빌드 컨텍스트에서 제외) · `package.json`(스크립트 4개, `playwright-core` 1.66.1 정확 고정) · `scripts/verify-local/{browser,db-env,procs,report,compose.localverify.yaml}`.

## 바뀐 과정에서 배울 것

**계획 r1 → r2 (레드팀 5건).** 초안의 "3중 방어"는 잔여 검사가 마스킹과 **같은 정규식 목록**을 썼다. 레드팀이 "같은 사각지대를 공유해 사실상 방어가 하나"라고 짚었고(RT-1, 치명), r2 가 `scan.ts` 를 마스킹과 코드를 공유하지 않는 독립 검사로 갈랐다. 나머지 넷도 r2 에 반영됐다 — 보고서가 SHA 만 남겨 낡은 보고서를 못 거르던 것(RT-2 → dirty·작업 트리 지문), 정리가 단계 순서의 마지막일 뿐이던 것(RT-3 → `try/finally`+`state.json`), 사람의 dev DB 에 마이그레이션을 돌리던 것(RT-4 → 일회용 `pf-localverify`), 이슈 500건 상한에서 조용히 중복이 생기던 것(RT-5 → 열린 이슈 갱신·상한 도달 시 `--apply` 거부).

**구현 사이클 1 → 3 (리뷰 3회, 재작성 3/6).** 구현이 첫 전체 실행에서 **스스로** 잡은 것 둘이 있다 — `images` 거짓 통과(위 블록)와 WSL VM 정지(아래). 리뷰가 잡은 것은 다음 순서다.

| 사이클 | 지적 | 교정 |
|---|---|---|
| 1 (🟡, 18건) | `.env.dev` 의 DB 접속 문자열이 `db.log` 에 평문 기록(REVIEW-1) · 같은 입력 재실행 시 중복 댓글(REVIEW-2) · 입력 해시가 파일 이름뿐(REVIEW-3) · 기본 기준 커밋 `6c90be8` 고정(REVIEW-9/IMPACT-1) · mask/scan 의 줄 전체 디코딩(REVIEW-8) | `exec` 에 `redactOutput` · 입력 해시를 이슈 본문·댓글에 · 내용 해시 · 기준 커밋은 인자로만 · **scan 만** 부분 디코딩으로 고침 |
| 2 (🟡) | **mask 는 그대로**여서 떠돌이 `%` 하나가 줄 전체 디코딩을 끔(BUGFINDER-1) · docker 프로브가 판정 명령이라 WSL docker 가 없으면 런 전체 중단(BUGFINDER-4) · reclaim 실패 무시(BUGFINDER-3) · `compose ps` 종료 코드 무시(BUGFINDER-2) | mask 를 묶음 단위로 · 프로브를 관측용으로 · `reclaimDocker`(`runChecked`) · `queryLeftover` |
| 3 (🟡, 수렴 감시) | 묶음 안의 `%FF` 가 유효한 `%XX` 까지 원문으로 남김(BUGFINDER-1) · teardown 이 이전 `state.json` 삭제(REVIEW-1/BUGFINDER-2) · reclaim 이 프로브보다 앞(BUGFINDER-3) | **고치지 않고 기록**(A20) |

**교훈 셋.**
- **같은 자리가 세 번 틀렸다.** mask 의 디코딩 단위가 줄 전체 → 묶음 → (아직 안 닫힌) 바이트 단위 순으로 한 칸씩만 좁혀졌다. 각 수정이 **지적된 입력**만 닫고 "폴백 단위가 얼마나 거친가"라는 부류는 닫지 않았다. 또 사이클 1 에서 scan 만 고치고 mask 는 두었는데, 독립 방어선이라는 설계 때문에 두 파일이 **같은 결함을 따로따로** 가진다.
- **함수 단위로 닫았다고 흐름이 닫힌 것은 아니다.** `reclaimDocker` 는 실패 시 `state.json` 을 남기도록 고쳐 단위 시험도 통과했는데, 그 예외가 `finally` 의 `stepTeardown` 으로 가서 파일을 지웠다(사이클 3). `stepTeardown` 은 export 되지 않아 시험이 없었다.
- **"못 봤다"를 "없다"로 읽지 않는다.** `dockerOk=false`(프로브 전)를 "남은 것 없음"으로 읽은 것이 teardown 결함의 뿌리이고, `compose ps` 조회 실패를 "비어 있음"으로 읽은 것(BUGFINDER-2)도 같은 형이다.

**결정 기록.** 사용자는 계획 4건(Q1~Q4)을 전부 추천안으로 승인했다. 추천과 다른 선택은 IMPACT-1 하나다 — 추천(기록만)이 아니라 영향 리뷰어의 권고대로 nginx Trivy 를 별도 잡으로 분리했다(A17). 로그아웃 기대값은 401 이 아니라 200 이 맞고(계약 `03-api-contract §1`), 쿠키 없는 로그아웃이 200 이 아니면 live 단계를 **실패**로 올렸다(A18).

**WSL VM 정지(구현이 실측으로 발견).** WSL 은 세션이 없으면 VM 이 멈춰 컨테이너와 Windows→WSL 포트 전달이 사라진다(`wsl -l -v` 가 `Stopped`). 첫 실행에서 api·worker 가 `ECONNREFUSED` 로 죽어 알았다. 그래서 `db` 단계가 `wsl … sleep infinity` 를 세션 유지용으로 띄우고 `image: wsl` 로 `state.json` 에 적는다. 이 사실은 이번 런에만 매인 것이 아니라 **이 PC 환경의 사실**이라 교육 문서보다 `docs/design/02-dev-environment.md` 나 `risks.md` 에 있어야 한다(문서화 에이전트에게 넘길 것).

## "이제 혼자 수정하려면"

| 바꾸려는 것 | 어디를 보나 | 주의 |
|---|---|---|
| 마스킹 규칙(패턴 추가·삭제) | `scripts/ops-log/mask.ts:11-34` `RULES` | 순서가 의미를 가진다. `scan.ts` 는 건드리지 않아도 독립적으로 검사한다. 시험 표본의 인코딩된 값은 시험 안에서 런타임에 만든다(gitleaks 오탐 회피) |
| `%FF` 결함 닫기 | `mask.ts:39-47` · `scan.ts:77-83` | 두 파일을 함께, 두 시험 파일 모두에 `code%3D%61%62%63%FF` 추가 |
| 이슈 등재 조건(건수·상한) | `main.ts:46-49` 기본값, 인자 `--min-count`·`--max-issues`·`--list-limit` | 치명 오류는 건수와 무관하게 후보(`policy.ts:108-110`) |
| 이슈 라벨·gitleaks 위치 | `--label`·`--gitleaks <명령>`, WSL 기본 `main.ts:35` | 라벨은 스크립트가 만들지 않는다(없으면 종료 코드 3) |
| 지문에 넣을 필드 | `fingerprint.ts:22-37` | 바꾸면 기존 이슈와 연결이 끊긴다 |
| `verify:local` 단계 추가·순서 | `report.ts:6-17` `STEP_IDS` · `verify-local.ts:771-794` `RUNNERS`·`ORDER` | `preflight`·`teardown` 은 `--only` 에서도 항상 돈다(`report.ts:151`) |
| 격리 검사 대상 | `isolation.ts` + `verify-local.ts` 의 `stepIsolation` | 호출: `bun run verify:local --base-commit <해시>`. 기준이 조상이 아니면 실패한다 |
| 로컬 DB 포트·프로젝트 이름 | `db-env.ts:12-13` · `compose.localverify.yaml` · `verify-local.ts` 의 `PROJECT` | 사람의 dev DB(55432)와 겹치지 않게 유지 |
| 이미지 확인 항목 | `images.ts:9-46` + `EXPECTED_IMAGE_IDS`(`:73`) | 둘을 같이 고친다 |
| 스크린샷 장면·가림 | `screenshots.ts:51-71` `SCENES` · 고정 응답 `:19-28` | UI 가 바뀌면 `bun run screenshots` 로 재촬영. 이름은 가짜이고 이름 칸을 가린다 |
| CI 의 nginx 스캔·푸시 조건 | `build.yml:111`(nginx-scan) · `:130-131` · `:145` | `needs`+`if: !cancelled()` 짝을 깨지 않는다 |
| 같은 출처 proxy 규칙 | `dev-proxy.ts:8-15` | 운영 규칙의 정본은 `infra/nginx/conf.d/pf.conf:77-112` |

**리뷰어가 증거를 인용할 때**: 먼저 `bun run verify:local --check-fresh` 가 `신선` 인지 보고, `낡음` 이면 `bun run verify:local --images` 를 다시 돌린 뒤 `.local-verify/report.md` 를 인용한다. 못 돌린 것은 `불가` 로 적는다.

**남은 결함 3건의 닫는 법**은 위 블록 해설의 "수정 포인트"에 있다(mask·scan `%FF` / `verify-local.ts:754-755` / `:216`). `tech-debt.md`·`risks.md` 기록은 6단계 문서화 몫이다.

## 남은 질문 (사용자가 이어서 물어보면 좋은 것)
- `mask.ts` 와 `scan.ts` 를 "바이트 단위 부분 디코딩"으로 함께 고치되 두 구현이 다시 같은 코드로 수렴하지 않게 하려면, 독립성을 어떤 시험(공통 입력 표 → 두 쪽 모두 단언)으로 지킬 것인가?
- `verify:local` 의 `finally` 경로 전체(예외 → teardown)를 시험하려면 `stepTeardown` 을 export 하고 `Ctx` 를 주입 가능하게 만들어야 한다. 이 L2 한계를 어디까지 풀 것인가?
- 운영 첫 배포 뒤 `ops-log:issues` 를 실제 qd 로그로 처음 돌릴 때, dry-run 결과의 어떤 줄을 보고 `--apply` 로 넘어가면 되는가(gitleaks 8.30.1 설치 포함)?

---

## 커밋 메시지 (복사해서 바로 사용 가능)
> 기존 커밋 컨벤션을 따름 (`git log` 확인 결과: 한국어 Conventional Commits `type(scope): 제목`, 개조식 본문, `Authorship` 트레일러 + `Co-Authored-By`). 계획(Q2=A)에 따라 **`auth-menu.tsx` 는 별도 커밋**이다 — 먼저 ①, 그다음 ②. 문서 변경(README·tech-debt·risks·런북 등 6단계 문서화 산출)은 이 메시지에 넣지 않았다 — 같은 커밋에 포함하면 마지막 불릿에 한 줄 더한다.

**① 먼저**
```
fix(web): 로그인 상태 확인 실패 화면에 로그인 오류 안내를 함께 보인다

- auth-menu.tsx 의 error 분기 안에 notice 가 있으면 오류 문구 아래에 함께 그림(3줄, 블록 밖 변경 없음)
- 직전 리뷰 잔여 REVIEW-5(17-8 ①)를 로그인 경로와 격리해 해소: 요청·쿠키·리다이렉트는 건드리지 않고 렌더 분기 하나만 바꿈
- 검증: typecheck 통과, 렌더 변화는 verify:local browser 단계의 메뉴 네 상태 단언으로 확인(고치기 전 ⓓ 실패 → 후 통과)

Authorship: G
Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
```

**② 그다음**
```
feat(scripts): 로컬 실기 검증·스크린샷·운영 로그 이슈 등재 도구를 더한다

- verify:local: preflight→isolation→l1→l2→db→stack→live→browser→(images)→teardown 을 한 명령으로 돌려 .local-verify/report.md 에 원 명령·원 종료 코드·작업 트리 지문을 남김, --check-fresh 로 신선도 판별
- 로컬 스택: Windows bun 프로세스 + 같은 출처 dev-proxy(:8080) + WSL docker 일회용 Postgres(pf-localverify:55434), 사람의 dev DB 는 사용 안 함
- 정리 보장: try/finally·신호 처리기·state.json 즉시 기록, 정리 조회 실패는 잔존으로 접음, 격리 검사는 --base-commit 을 줄 때만 동작
- screenshots: Edge(playwright-core 1.66.1 고정)로 화면 3종을 docs/portfolio/screenshots/ 에 재생성, /api/me 고정 응답·이름 칸 가림, manifest.json 에 촬영 조건 기록
- ops-log: 로그→허용 필드→마스킹→독립 잔여 검사→gitleaks 8.30.1(--apply 전제)→지문 중복 제거→gh 이슈·재발 댓글, 기본 dry-run
- build.yml: nginx Trivy 를 nginx-scan 잡으로 분리해 앱 이미지 빌드·스모크·스캔이 건너뛰어지지 않게 하고 GHCR 푸시는 nginx-scan 성공 뒤에만 허용, 스모크 출력을 진입점별로 보존
- .gitignore·.dockerignore 에 .local-verify·ops-logs 추가, package.json 스크립트 4개와 playwright-core 추가
- 사용자 결정: nginx 스캔 분리(A17), 인증 없는 로그아웃 비-200 은 live 실패(A18), 리뷰 3사이클 수렴 감시 발동 후 잔여 3건은 기록하고 진행(A20)
- 검증: bun test scripts/ops-log·verify-local·dev-proxy·screenshots 115 pass / 0 fail, verify:local --images 전 단계 통과(루트 bun test 1456 pass)
- 미검증: build.yml 분리 구조(PR CI 첫 실행이 L3), 실제 GitHub 로그인 왕복(--hold 로 사람 확인), gitleaks 실행(이 PC 에 없음), 운영 L4
- 미닫음: mask·scan 의 %FF 묶음(ops-log), teardown 의 이전 state.json 삭제와 reclaim·프로브 순서(verify-local) — TD·리스크로 기록

Authorship: G
Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
```
