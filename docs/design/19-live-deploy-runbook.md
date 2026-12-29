# 19. 운영 배포 런북 — 로그인 가능한 최소 공개 사이트 (수동 pull)

집 서버 한 대에 api·worker·web·postgres·nginx 를 compose 로 올리고 Tailscale Funnel 로 공개하는 절차다. 이미지는 CI(`.github/workflows/build.yml`)가 main 에서 GHCR 에 올리고, 서버는 사람이 pull 한다. **자동 배포 루프(릴리스 게이트·systemd 타이머)는 아직 없다** — [TD-17](../domains/tech-debt.md) 17-2. 이 문서의 명령은 작성 시점의 파일 구성(`infra/compose/compose.live.yaml`·`infra/nginx/`·`infra/docker/`)을 기준으로 하며, **서버에서 한 번도 실행되지 않았다.** 실제 동작을 봐야 아는 것은 [리스크](../domains/risks.md) R-1~R-11 에 있다. 첫 기동에서 막히면 그 항목부터 본다.

공개 주소는 `https://qd.tail91f132.ts.net`, GHCR 패키지는 `ghcr.io/1985jwlee/pf-server`·`pf-web` 이다. `<SHA>` 는 배포할 **main** 커밋의 40자 SHA 이고 이미지 태그는 그 앞 7자인 `sha-<7자>` 다. GHCR 의 `sha-` 태그는 main 에서만 생긴다.

## 1. OAuth App 배정과 비밀

| 용도 | App | 콜백 | 값을 두는 곳 |
|---|---|---|---|
| 운영 | **지금까지 쓰던 GitHub OAuth App** | `https://qd.tail91f132.ts.net/api/auth/github/callback` | 서버 `~/pf/.env` 만 |
| 개발 | **새로 만드는 App** | `http://localhost:8080/api/auth/github/callback` | 개발 PC `.env.dev` 만 |

`OAUTH_STATE_SECRET` 은 운영과 개발이 **같은 값**을 쓴다(사용자 결정, ANSWERS A5). 개발 PC 의 값이 새면 운영 state 쿠키를 위조할 수 있고, 이 위험은 알고 감수했다. 회전할 때는 두 곳을 함께 바꾼다(6절 비밀 회전).

## 2. 환경파일 규약

1. 운영 `.env` 는 **서버 `~/pf/.env` 에만** 둔다. 개발 PC 에서 만들 때는 저장소 밖 임시 파일로 만들어 `scp` 로 올리고 지운다. git·이미지에 넣지 않는다(`.gitignore` 의 `.env.*`, `.dockerignore`). 서버에서 `chmod 600`.
2. 운영 `.env` 에서 기존 값을 그대로 쓰는 것은 셋뿐이다 — `GITHUB_CLIENT_ID`·`GITHUB_CLIENT_SECRET`(지금까지 쓰던 App)·`OAUTH_STATE_SECRET`. 나머지(`PUBLIC_ORIGIN`·`GITHUB_REDIRECT_URI`·`COOKIE_SECURE=true`·`APP_ENV=production`·`SESSION_COOKIE_NAME=__Host-sid`·DB 비밀번호와 접속 주소 셋·`ADMIN_GITHUB_IDS`·`PF_IMAGE_TAG`)는 운영 값으로 새로 채운다. 견본은 `infra/compose/live.env.example` 이다.
3. 개발은 **`.env.dev` 만** 읽는다. 저장소 루트는 `bunfig.toml` 의 `env = false` 로 `.env` 를 자동으로 읽지 않고, 개발 스크립트(`db:migrate`·`db:seed`·`dev:api`·`dev:worker`·`worker`·`compose:up`·`compose:down`)는 `--env-file=.env.dev` 를 명시한다(`package.json`). 운영 비밀이 개발 PC 에 남지 않게 U4b 에서 루트 `.env` 를 지운다. `.env.dev` 는 `.env.*` 규칙으로 git 이 무시한다.
4. 사람 작업 순서는 **개발용 새 App 생성·`.env.dev` 구성 → 기존 App 콜백 변경**이다. 거꾸로 하면 콜백을 바꾼 순간부터 로컬 로그인이 막힌다.

## 3. 순서 한눈에

```
[PR 머지 전]   U0 호스트 점검 → U1 개발용 새 App 생성 → U1b .env.dev 구성 → U1d 운영이 될 기존 App 식별
[PR 머지 후]   U1c 로컬 로그인 확인(.env.dev) → (main push 로 이미지 푸시) → U2 GHCR 가시성
[서버]         U3 전제 확인 → U4 파일 반입·운영 .env → U4b 개발 PC .env 정리 → U5 기동
               → U1e 기존 App 콜백을 운영 주소로 → U6 Funnel
[확인]         U7 L4 확인 → U8 기록
[되돌리기]     U9
```

U1e(콜백 변경)는 U1c 로 개발 로그인이 새 App 으로 확인된 **뒤**, U7 에서 운영 로그인을 처음 시험하기 **전** 어느 때나 된다.

## 4. 작업 목록

| # | 언제 | 무엇을 | 완료 판정 |
|---|---|---|---|
| U0 | 배포 전 | **호스트 무결성·위생 점검** — `11-implementation-plan.md` 의 "S8 배포 전 필수"(사용자 직접): 무허가 프로세스·cron·systemd·컨테이너·자격증명, `0.0.0.0` 으로 열린 포트, 침해 컨테이너 정리 여부 | 점검 결과를 11-plan S0 잔여 표의 해당 행에 날짜와 함께 기록 |
| U1 | 언제든(먼저) | **개발용 새 OAuth App 생성**(만들었으면 확인만) — Homepage `http://localhost:8080`, callback `http://localhost:8080/api/auth/github/callback`(`.env.example` 의 개발 `GITHUB_REDIRECT_URI` 와 글자까지 같게, `02-dev-environment.md` 의 App 등록 표) | 새 App 의 Client ID·Secret 확보 |
| U1b | U1 뒤 | **`.env.dev` 구성** — 개발 PC 저장소 루트에서 `cp .env.example .env.dev`(있으면 확인) 뒤 개발 값, U1 의 Client ID·Secret, `OAUTH_STATE_SECRET`(지금 `.env` 의 값과 같게), `ADMIN_GITHUB_IDS` 를 채운다. `git check-ignore -v .env.dev` 가 `.gitignore` 의 `.env.*` 를 보이는지 확인 | 위 명령 출력, `git status` 에 `.env.dev` 가 안 보임 |
| U1d | U1b 뒤 | **운영이 될 기존 App 식별** — 지금 `.env` 의 `GITHUB_CLIENT_ID` 가 GitHub Developer settings 의 어느 App 인지 확인한다(그 App 이 운영이 된다). 이 단계에서는 콜백을 바꾸지 않는다 | App 이름 메모(ID·시크릿은 적지 않는다) |
| U1c | **PR 머지 후** | **로컬 로그인 확인(`.env.dev`)** — `bun run compose:up` → `bun run db:migrate` → `bun run dev` → `http://localhost:8080` 또는 api 직접 경로로 로그인 → `/api/me` 가 `kind: "user"`. 머지 전에 확인하려면 `bun --env-file=.env.dev …` 를 직접 준다 | `/api/me` 응답 확인 |
| U2 | 첫 main 이미지 푸시 뒤 | GHCR 패키지 `pf-server`·`pf-web` 의 가시성을 **Public** 으로(패키지 설정). 비공개로 두려면 서버에서 `read:packages` 권한 토큰으로 `docker login ghcr.io`. **두 패키지 모두에 그 태그가 있는지 본다**(build 실행의 server·web 두 갈래가 모두 초록인 SHA 만 쓴다 — 한쪽만 푸시된 SHA 가 생길 수 있다, TD-17 17-6) | 서버에서 `docker pull ghcr.io/1985jwlee/pf-web:sha-<7자>` 와 `pf-server` 둘 다 성공 |
| U3 | 서버 | **전제 확인** — pf 전용 rootless Docker 데몬 응답(`docker info` 의 rootless 표시, ADR-054 결정 3 의 uidmap·linger·AppArmor) · `docker info` 의 `Cgroup Driver: systemd`·`Cgroup Version: 2` · `cat /sys/fs/cgroup/user.slice/user-$(id -u).slice/user@$(id -u).service/cgroup.controllers` 에 `memory pids`(자원 상한이 실제로 걸리는 조건) · rootlesskit 포트 드라이버(`systemctl --user show docker -p Environment`) · `docker compose version` · `ss -ltn` 에 28080 없음 · `tailscale funnel status` 로 443 사용 현황 · `df -h` 로 루트 디스크 여유 | 항목별 출력 확인. cgroup 조건이 안 맞으면 Docker rootless 문서의 위임 설정을 먼저 하거나 상한 없이 가는 사실을 위험으로 기록(R-9) |
| U4 | 서버 | **파일 반입** — `~/pf` 에 저장소와 같은 상대 경로로 8개: `infra/compose/compose.yaml`, `infra/compose/compose.live.yaml`, `infra/compose/init/01-roles.sh`, `packages/db/roles.json`, `infra/nginx/nginx.conf`, `infra/nginx/conf.d/pf.conf`, `infra/compose/live.env.example`, `infra/scripts/migrate-with-backup.sh`. 각각 `curl -fsSL --create-dirs -o <경로> https://raw.githubusercontent.com/1985jwlee/portpolio_backend/<SHA>/<경로>`. **운영 `.env`** 는 (가) 서버에서 `cp infra/compose/live.env.example .env` 후 편집기로 채우거나 (나) 개발 PC 의 **저장소 밖**(예: 홈 디렉토리 `pf-live.env`)에서 견본을 채워 `scp pf-live.env <서버>:~/pf/.env` 하고 로컬 파일을 지운다. 어느 쪽이든 서버에서 `chmod 600 ~/pf/.env`. 값: 기존 셋(U1d 의 App, `.env.dev` 와 같은 `OAUTH_STATE_SECRET`) + 새 값(DB 비밀번호 `openssl rand -hex 24`, DB 주소 셋은 같은 비밀번호로, `PF_IMAGE_TAG=sha-<7자>`, `ADMIN_GITHUB_IDS` = 본인 숫자 ID(`https://api.github.com/users/<이름>` 의 `id`), 나머지는 견본의 운영값 그대로) | `ls -R ~/pf` 가 목록과 같고, `stat -c %a ~/pf/.env` 가 `600`, `pfc config -q` 종료 0(필수 값 누락 없음), 그리고 **rootless 에서는 `chmod 755 ~/pf/infra/nginx/conf.d`** — `curl --create-dirs` 가 만든 디렉터리는 750 이라 컨테이너의 nginx(uid 101, 호스트에서는 subuid)가 `conf.d` 를 읽지 못해 서버 블록 없이 떠 `/nginx-health` 가 거부된다(R-21) |
| U4b | U4 확인 뒤 | **개발 PC 의 루트 `.env` 정리** — 운영 값이 서버에 들어간 것을 확인했으므로 루트 `.env` 를 지운다(비우지 않고 지운다). (나) 를 썼으면 저장소 밖 임시 파일도 지운다. 그 뒤 `bun run dev` 가 `.env.dev` 로 뜨는지 본다. **순서를 지킨다** — 서버에서 확인하기 전에 지우면 운영 값을 다시 만들 수 없다(GitHub 시크릿은 재발급만 된다) | `ls -a` 에 `.env` 없음, `.env.dev`·`.env.example` 만 남음, U1c 와 같은 로컬 로그인 성공 |
| U5 | 서버 | 기동(5절). 순서: `pull` → `up -d postgres`(healthy 대기) → `run --rm migrate` → `up -d` | `ps` 에서 postgres·api·worker·web·proxy 전부 healthy, `curl -s http://127.0.0.1:28080/nginx-health` 200 |
| U1e | U5 뒤 · U7 전 | **지금까지 쓰던 OAuth App 을 운영용으로 전환** — U1d 의 App 에서 Homepage `https://qd.tail91f132.ts.net`, Authorization callback `https://qd.tail91f132.ts.net/api/auth/github/callback`(서버 `GITHUB_REDIRECT_URI` 와 글자까지 같게) | App 화면의 콜백이 운영 주소. `git grep` 으로 Client ID 문자열이 저장소에 0건 |
| U6 | 서버 | Funnel: `tailscale funnel --bg --https=443 http://127.0.0.1:28080`(ADR-033). `tailscale funnel status` 로 확인 | 외부(휴대폰 셀룰러)에서 `https://qd.tail91f132.ts.net` 이 열린다 |
| U7 | 개발 PC·서버·브라우저 | 아래 7절 L4-1~L4-12 | 각 항목 결과를 8절 형식으로 |
| U8 | 확인 뒤 | 8절 형식으로 기록: G3 결과 파일과 ADR-022 G3 행, TD 16-6 닫힘, 머지 후 비밀 스캔(L4-9), README 운영 확인 날짜, 11-plan S0 잔여 G7 "Funnel 실경유"(L4-6 결과) | 문서 커밋(사람이 쓴 기록이면 `Authorship: H`) |
| U9 | 필요 시 | 되돌리기(5절 끝) | — |
| (선택) | 언제든 | `build.yml` 의 `config-check`·`image`·`nginx-scan` 을 브랜치 보호 필수 검사에 올릴지 결정(저장소 설정 — TD-17 17-6). `nginx-scan` 은 nginx 이미지의 높음 이상 취약점을 보는 잡이고 **푸시만 막는다**(`PUSH_ALLOWED`) — 필수 검사에 넣지 않으면 nginx CVE 가 있어도 PR 머지는 막히지 않는다 | 저장소 설정 |

## 5. 명령

모든 compose 명령은 `~/pf` 에서 아래 접두(이하 `pfc`)로 실행한다. 셸 별칭으로 둔다.

```
docker compose --env-file .env -f infra/compose/compose.yaml -f infra/compose/compose.live.yaml
```

- **최초 기동**: `pfc pull` → `pfc up -d postgres` → `pfc ps` 로 healthy 확인 → `pfc run --rm migrate`(출력 `db:migrate: 적용 events, guestbook, identity`) → `pfc up -d` → `pfc ps`.
- **업데이트(새 이미지)**: 새 `<SHA>` 는 **main 커밋**이어야 한다(그 밖의 태그는 GHCR 에 없다). U4 반입을 새 `<SHA>` 로 다시 한다(설정이 바뀌었을 수 있다) → `.env` 의 `PF_IMAGE_TAG` 교체 → `pfc pull` → `bash infra/scripts/migrate-with-backup.sh` → `pfc up -d`. 스크립트는 암호화한 백업이 성공한 뒤에만 `migrate` 를 돌린다(아래 "직전 백업"). 업데이트에서는 `pfc run --rm migrate` 를 직접 치지 않는다. proxy 는 다시 만들 필요가 없다 — nginx 가 상류 이름을 10초 주기로 다시 푼다(`infra/nginx/conf.d/pf.conf` 의 `resolve`, 최초 기동 때 L4-10 으로 확인). 그래도 업데이트 직후 502·503 이 계속되면 `pfc restart proxy` 를 한 번 하고 그 사실을 기록한다(재해석 실패 신호, R-2). nginx 설정 파일이 바뀐 업데이트면 마운트 내용 변경을 compose 가 감지하지 못하므로 `pfc restart proxy` 를 붙인다.
- **마이그레이션 정책**: 마이그레이션은 앞으로만 호환이다([09](09-ci-cd.md) §4). CI 의 `check:migration-additive` 가 새 마이그레이션이 "추가만" 하는지 보고, 아니면 SQL 에 이유(`-- compat: …`)를 적어야 통과시킨다. 직전 코드로 실제로 돌려 보는 시험은 아직 없다(TD-17 17-2).
- **직전 백업(`infra/scripts/migrate-with-backup.sh`, TD-17 17-10 ④)**: `pg_dump` 를 `age` 로 바로 암호화해 `BACKUP_DIR/pre-migrate/` 에 두고, 성공했을 때만 `migrate` 를 돌린다. 백업이 실패하거나 `BACKUP_DIR` 이 DB 와 같은 디스크면 멈춘다. `--backup-only` 를 주면 백업만 한다. 2026-12-24 에 서버에서 처음 실행했다(8-6절).
  - 처음 한 번 준비: ① 개발 PC 에서 `age-keygen -pq=false -o pf-backup.key` 로 키를 만든다(`age` 1.3 이상은 기본이 `age1pq1…` 양자내성 키인데 서버의 1.1.1 은 읽지 못한다). 개인키는 서버에 올리지 않고 사본을 오프라인에 하나 더 둔다(잃으면 백업을 풀 수 없다). ② 서버에서 `df -h ~/.local/share/docker /raid` 의 두 장치가 다른지 본다. DB 가 이미 `/raid` 에 있으면 `BACKUP_DIR` 을 루트 디스크로 잡는다. ③ `age` 를 설치하고 `sudo install -d -o pf -g pf -m 700 /raid/pf-backup` 로 폴더를 만든다. ④ `.env` 에 `BACKUP_AGE_RECIPIENT`(공개키)와 `BACKUP_DIR` 을 채운다. `sudo` 가 필요한 ②③ 은 `quadrature` 셸에서 한다 — `pf` 계정은 암호와 `sudo` 권한이 없다. `.env` 를 고치고 스크립트를 돌리는 것은 `pf` 셸이다.
  - 복원 확인(개발 PC, 일회용 컨테이너): 백업 파일을 옮겨 아래를 돌리고 사용자 수를 운영과 견준다. 첫 백업 뒤에 꼭 한 번 한다. 정기 복원 시험은 S8-4 다.
    ```
    set -o pipefail
    docker run -d --rm --name pf-restore -e POSTGRES_PASSWORD=tmp postgres:18-alpine
    sleep 10
    age -d -i pf-backup.key <백업 파일> \
      | docker exec -i pf-restore pg_restore --exit-on-error --no-owner --no-privileges -U postgres -d postgres \
      && docker exec pf-restore psql -U postgres -Atc "select count(*) from identity.user_account"
    docker stop pf-restore
    ```
  - 백업은 지우지 않고 쌓는다. 매일 백업·회전·외부 보관은 아직 없다(S8-4).
- **`0001_display_name_length_check`(적용됨, 2026-12-24)**: 이것이 위에서 말한 두 번째 마이그레이션이다([TD-19](../domains/tech-debt.md) 19-1). 첫 백업의 복원을 확인한 뒤 운영에 적용했다(8-6절). 그래서 업데이트에서 마이그레이션 단계를 건너뛰던 예외는 끝났고, 업데이트마다 위 절차대로 `migrate-with-backup.sh` 를 돌린다. 되돌릴 이미지 `sha-08c2695` 도 이름을 20자로 막으므로 되돌려도 40자 제약에 걸리지 않는다. `0001` 은 `check:migration-additive` 가 생기기 전에 `main` 에 들어와 CI 가 판정하지 않았고, 앞의 근거는 두 이미지의 코드를 비교해 본 것이다.
- **되돌리기(U9)**: `.env` 의 `PF_IMAGE_TAG` 를 직전 값으로 → 반입 파일도 직전 `<SHA>` 로 → `pfc up -d`(설정이 바뀌었으면 `pfc restart proxy`). 마이그레이션은 되돌리지 않는다. 사이트 표기를 `portfolio` 로 바꾸기 전의 web 이미지로 되돌리면 새 `live:check` 의 `ssr` 항목이 실패한다. 이 실패는 되돌리기가 실패했다는 뜻이 아니다.
- **2026-12-25 변경의 배포 순서(PR 둘)**: ① Bun·`elysia`·`next` 업그레이드([TD-21](../domains/tech-debt.md))를 먼저 병합·배포한다. ② 그다음 BFF 전달자·Eden([TD-20](../domains/tech-debt.md) 20-1·20-2)을 올린다. ②에서는 nginx 설정을 바꾸지 않는다(`/api/*` 는 계속 api 직행). 상류 전환(20-3)은 BFF 가 든 web 이미지가 떠 있는 것을 확인한 뒤의 별도 일이다. **①보다 앞 태그로 되돌리면 고친 취약점이 다시 돌아온다** — 되돌렸으면 기록하고 곧 다시 올린다. 병합 뒤에는 병합 커밋의 `ci` 에서 `audit` 잡(`bun audit` 와 `check:advisories`) 결과를 확인한다.
- **G3 실패 시**: ADR-022 — `Dockerfile.web` 실행 단계를 Node 22 로 바꾸는 PR 을 내고 새 이미지로 업데이트한다.
- **Funnel 끄기**: `tailscale funnel --https=443 off`. 사이트 전체가 닫히고 대체 페이지는 아직 없다(TD-17 17-3).
- **로그**: `pfc logs -f api web proxy`. nginx 접근 로그는 쿼리·IP 를 남기지 않는다. 컨테이너 로그는 `json-file` 20MB × 10개로 회전한다(compose 설정이라 데몬 설정과 무관). 일 단위 아카이브는 아직 없다(TD-17 17-2).
- **자원 상한**: 서비스별 메모리·pids 상한이 `compose.live.yaml` 에 있다. `docker inspect` 의 `OOMKilled` 가 참이거나 재시작이 반복되면 해당 값을 올리는 PR 을 낸다. 상한은 cgroup v2 + systemd 에서만 적용된다(U3, R-9).
- **재부팅 후**: rootless 데몬(linger)·`restart: unless-stopped`·`funnel --bg` 로 자동 복귀하는지 첫 재부팅 때 관찰한다(S0 잔여 G14 재부팅 항목과 같은 관찰).

### 5-0-1. 방명록(S3)을 처음 올리는 배포

`compose.live.yaml`(worker 의 `stop_grace_period: 30s`)·`migrate-with-backup.sh`·`infra/nginx/conf.d/pf.conf`(목록 조회 제한)가 함께 바뀐다. 아직 운영에서 실행해 보지 않은 절차다.

1. 새 커밋의 파일을 서버로 반입한다.
2. `PF_IMAGE_TAG` 교체 → `pfc pull` → `bash infra/scripts/migrate-with-backup.sh`. 출력에 `적용 events, guestbook, identity` 가 보여야 한다.
3. `pfc up -d` → `pfc restart proxy`(nginx 설정 반영). **2번을 건너뛰면 안 된다.** 표가 없으면 로그인은 되지만 `/api/me` 가 "잠김"으로 답하고 글쓰기와 목록은 500 이며 worker 는 `unhealthy` 가 된다.
4. `pfc ps` 에서 worker 가 healthy 인지 본다.
5. 브라우저에서 `/ko/guestbook` 을 열어 화면으로 글 하나를 쓰고 목록에 나오는지 본다. 페이지 HTML 에 그 글이 들어 있는지(서버 렌더)와 `pfc logs web` 에 `guestbook prefetch failed` 가 없는지 확인한다. 공개 주소의 `/` 는 `/ko`·`/en` 으로의 307 이어야 한다.
   - 사람이 볼 것(L4): 실제 로그인 뒤 원래 화면으로 돌아오기, 표시 이름 변경, 두 언어, 콘솔 CSP 위반 0, 스크린리더·400% 확대·터치.
   - `bun run live:check` 는 `/` 307 과 `/ko` 를 보지만 **방명록은 보지 않는다.** 화면 배포 전의 사이트에 새 `live:check` 를 돌리면 실패한다. `ssr` 은 HTML 의 `portfolio` 를 찾으므로, 그 표기 변경(2026-12-29)을 배포하기 전의 운영에 돌려도 실패한다.
   - 공개한 날짜를 배포 기록에 적는다. 보관 정리 30일 기한을 이날부터 센다([TD-23](../domains/tech-debt.md) 23-1).
6. DB 크기(`pg_database_size`)와 서버 디스크 여유(`df`)를 배포 기록에 적는다. 정기 확인이 이 값과 비교한다.

직전 백업은 `identity.request_key` 와 `guestbook.request_key` 의 내용을 뺀다(구조만 담는다).

**되돌리기**: 글쓰기만 막으려면 쓰기 잠금을 켠다. 코드를 되돌리려면 직전 이미지 태그로 `pfc up -d` 한다. 새 표는 남고 옛 코드는 읽지 않는다. **직전 이미지로 `migrate` 를 다시 돌리지 않는다.** 옛 `roles.json` 이 새 표의 권한을 거둬 간다. 옛 web 이미지에서 `live:check` 의 `ssr` 실패는 5절의 U9 설명을 본다.

### 5-0-2. 쓰기 잠금

```
pfc exec worker bun apps/worker/src/cli/main.ts admin write-lock on --reason "<사유>"
pfc exec worker bun apps/worker/src/cli/main.ts admin write-lock off
```

사유는 200자 이하이며 방문자에게 그대로 보인다. `--reason` 은 `on` 에만 줄 수 있다. 종료 코드는 0 성공, 1 실패, 2 사용법 오류, 78 설정 오류다. `실패` 뒤에 "적용됐는지 확인하지 못했다"가 나오면 같은 명령을 다시 실행한다.

### 5-0-3. 올라간 글 내리기

앱에는 숨김 명령이 없다(S6-3). 급할 때는 DB 관리자로 `pfc exec -T postgres psql -U postgres -d pf` 에 접속해 **두 표를 한 트랜잭션에서** 고친다.

1. 도배라면 먼저 쓰기 잠금을 켠다.
2. 글 id 를 확인한다. `GET /api/entries` 응답의 `id` 가 `guestbook.entry.id` 이고 `guestbook_read.entry_view.entry_id` 다.
3. 트랜잭션 안에서 `guestbook.entry` 의 `status` 를 `hidden` 으로(`id = <글 id> AND status = 'visible'`), `guestbook_read.entry_view` 의 `status` 를 `hidden` 으로(`entry_id = <글 id>`) 바꾼다. `version` 은 바꾸지 않는다.
4. 한 세션의 글을 모두 내리려면 `guestbook.entry` 를 `author_session_id`(로그인 글은 `author_user_id`)로 고르고, `entry_view` 는 그 글 id 목록으로 고른다.
5. 바뀐 행 수가 두 표에서 같은지 확인하고 커밋한다. **`entry_view` 쪽이 적으면 되돌리고 몇 초 뒤 다시 한다.** 아직 목록에 반영되지 않은 글이라 지금 커밋하면 뒤늦게 `visible` 로 올라온다.
6. 목록에서 사라졌는지 보고 한 일을 운영 기록에 적는다. 이 방법은 감사 기록을 남기지 않는다.

두 표를 다 고치는 이유는 목록이 읽기 표만 보고, 나중의 재구성(S6-5)은 쓰기 표에서 다시 만들기 때문이다. **내리기는 삭제가 아니다.** 본문 사본이 `entry`, `outbox_event`, `inbox_message`, `request_key`, 백업에 남는다.

### 5-0-4. 정기 확인과 503 대응

자동으로 사람을 부르는 장치는 없다. 배포 직후 하루 동안은 하루 한 번, 그 뒤로는 주 1회 본다. `dead` 는 `pfc ps` 에 나타나지 않으므로 헬스 본문을 따로 본다.

```
pfc exec -T worker bun -e "console.log(await (await fetch('http://127.0.0.1:3003/healthz')).text())"
```

| 무엇 | 정상 | 아니면 |
|---|---|---|
| `pfc ps` 의 worker 상태 | healthy | worker 로그에서 `job`·`event dead` 를 찾는다 → `pfc restart worker` → 5분 안에 돌아오지 않으면 쓰기 잠금을 켜고 이슈를 만든다 |
| 헬스 본문의 `dead` | 0건 | `outbox_event`·`inbox_message` 에서 `status='dead'` 인 행의 `id`(inbox 는 `message_id`)·`type`·`attempts`·`last_error` 를 본다. 원인을 고친 뒤 `status` 를 `new`(outbox) 또는 `received`(inbox), `attempts` 를 0, `next_attempt_at` 을 지금으로 되돌린다 |
| 로그 이슈화(8-4절) | 후보 없음 | `--min-count 1` 로 돌린다. 기본값 3건이면 한 번 난 `dead` 는 빠진다. 임대 회수 실패(`job failed`)도 상태가 바뀔 때 한 번만 남는다 |
| DB 크기 | 1GB 미만이고 디스크 여유가 충분 | 1GB 를 넘거나 방명록 화면을 공개하고 30일이 지나면 보관 정리(S6-6)를 다음 작업으로 올린다. 디스크 여유가 20% 아래면 쓰기 잠금을 켠다 |

**worker `/healthz` 가 503 이 되는 경우**: DB 확인 실패, 작업이 `max(3 × 주기, LEASE_SECONDS)` 넘게 성공하지 못함(`jobs`), 가장 오래된 미처리 메시지가 밀림 임계값을 넘음(`backlog`). 임계값은 `max(180, 재시도 대기 상한의 합 + MAX_ATTEMPTS × HANDLER_TIMEOUT_SECONDS + 53)` 초이고 기본 설정에서 260초다. `dead` 는 `degraded` 이며 503 이 아니다.

## 5-1. 서버의 rootless Docker 최초 설치 (2026-12-19 실제로 한 순서)

서버는 root 데몬(Jenkins·Gitea·MySQL 등)이 이미 돈다. pf 는 그 옆에 **전용 사용자 `pf` 의 rootless 데몬**을 하나 더 띄운다(ADR-054). root 데몬의 컨테이너는 건드리지 않는다.

1. 설치 전 root 데몬의 컨테이너 목록을 저장해 둔다: `docker ps -a --format '{{.Names}} {{.Status}}' | sort > ~/root-docker-before.txt`. 끝난 뒤 같은 명령의 출력과 `diff` 한다.
2. 사용자와 선행 조건(sudo): `sudo adduser --disabled-password --gecos "" pf`(`/etc/subuid`·`subgid` 가 자동으로 잡히는지 확인), `sudo apt-get install -y uidmap`, `sudo loginctl enable-linger pf`.
3. AppArmor 프로필(Ubuntu 24.04 는 `kernel.apparmor_restrict_unprivileged_userns=1`): `/etc/apparmor.d/home.pf.pf-rootless.bin.rootlesskit` 에 `abi <abi/4.0>,`·`include <tunables/global>`·`/home/pf/pf-rootless/bin/rootlesskit flags=(unconfined) { userns, include if exists <local/home.pf.pf-rootless.bin.rootlesskit> }` 를 쓰고 `sudo apparmor_parser -r` 로 올린다. 경로가 바이너리 위치와 글자까지 같아야 한다.
4. **`pf` 셸은 `sudo -iu pf` 가 아니라 `sudo machinectl shell pf@` 로 연다.** 앞의 방법은 사용자 systemd 세션이 없어 `systemctl --user` 가 `No medium found` 로 실패한다. `machinectl` 은 `systemd-container` 패키지에 있고, 이 서버에서는 설치할 때 `systemd`·`udev`·`libpam-systemd` 등 13개가 함께 갱신되고 `/var/run/reboot-required` 가 생겼다. 공유 서버라 설치 시점을 고른다.
5. `pf` 셸에서 정적 바이너리를 받는다(공식 체크섬이 없어 sha256 을 기록한다): `docker-29.1.3.tgz` `c019c608ba2bb009dd673f3230e4d743f36a78d36166c6c2444c05d0aa9ff0d9`, `docker-rootless-extras-29.1.3.tgz` `32dc3dd0d8b512ccf30a7efe84d360b5ade65ac4fec92a2a5ad0fe791da6ab0d`. `~/pf-rootless/bin` 에 풀고 `PATH` 에 넣은 뒤 `dockerd-rootless-setuptool.sh install --force`.
6. `pf` 는 root 데몬에 접근할 수 없으므로 `docker context use rootless` 로 둔다(`default` 로 두면 `permission denied`). `~/.bashrc` 에 `PATH` 를 넣는다.
7. 확인: `docker info` 에 `rootless`·`Cgroup Driver: systemd`·Docker Root Dir `/home/pf/.local/share/docker`, `docker compose version`(호스트의 Ubuntu 패키지 플러그인을 쓴다), `docker run --rm hello-world`, `cat /sys/fs/cgroup/user.slice/user-$(id -u).slice/user@$(id -u).service/cgroup.controllers` 에 `memory pids`. 마지막으로 1번의 `diff`.
8. 이 데몬의 네트워크는 `vpnkit`, 포트 드라이버는 `builtin` 이다. 클라이언트 IP(realip)가 이 구성에서 유지되는지는 L4-6 이 판정한다(R-7).


## 6. 비밀 회전(최소)

운영 OAuth 시크릿 유출이 의심되면 운영 App 에서 시크릿을 재발급하고 서버 `.env` 를 교체한 뒤 `pfc up -d api` 를 한다. `OAUTH_STATE_SECRET` 은 개발과 공유하므로 회전하면 `.env.dev` 도 같은 값으로 바꾼다. 전체 절차는 [13-incident-response.md](13-incident-response.md) 이고 리허설은 아직 하지 않았다(S8-8, TD-17 17-2).

## 7. L4 확인 항목

| # | 확인 | 방법 |
|---|---|---|
| L4-1 | 컨테이너 전부 healthy | 서버 `pfc ps` |
| L4-2 | 같은 출처 라우팅·nonce·SSR(로컬 대체) | **로컬 대체**: 개발 PC 에서 `bun run verify:local --images --base-commit <기준>` 의 `live` 단계(7-1절). 운영 주소를 직접 치지 않는다. **로컬로 못 보는 것은 비어 있다** — nginx 보안 헤더 6종(`live-check` 의 `security-headers`), `Secure` 쿠키(`session-cookie`), nginx 의 경로 규칙, 그리고 R-2 재해석(L4-10). 7-2절 |
| L4-2b | 로컬이 비운 것의 운영 확인(사람) | 로컬 대체가 보지 못한 위 네 가지는 운영에서 처음 본다. 사람이 개발 PC 에서 `bun run live:check https://qd.tail91f132.ts.net` 를 돌려 `security-headers`·`session-cookie`·`internal-blocked` 가 통과하는지 본다. **이 PC 의 이번 런은 하지 않았다 — 대기** |
| L4-3 | 로그인 → 표시 이름 → 로그아웃 | 브라우저: [GitHub로 로그인] → 운영 App 승인 → 화면에 표시 이름(+관리자) → [로그아웃] → 손님 이름으로 돌아옴. 개발자 도구 Network 의 `/api/me` 응답 `kind`·`isAdmin` 확인 |
| L4-4 | 하이드레이션·CSP 위반 0 | 위 과정 중 콘솔에 `Content Security Policy` 위반 0, 메뉴가 "확인하는 중"에서 바뀜(R-13) |
| L4-5 | 보안 헤더·내부 경로 차단 | **운영 전용** — L4-2b 결과의 `security-headers`·`internal-blocked` 항목. 로컬 `verify:local` 의 `security-headers` 는 `로컬 비대상` 이고 `internal-blocked` 는 nginx 가 아니라 `scripts/dev-proxy.ts` 가 흉내 낸 규칙이라 nginx 의 증거가 아니다 |
| L4-6 | realip 동작 | 개발 PC 에서 `/api/auth/github` 를 20회 연속 요청해 429 를 받은 직후 휴대폰(셀룰러)에서 같은 주소를 열어 302(GitHub 로 이동)면 통과. 휴대폰도 429 면 realip 실패(R-7·R-8). rootlesskit 포트 드라이버 값(`systemctl --user show docker -p Environment` 의 `DOCKERD_ROOTLESS_ROOTLESSKIT_PORT_DRIVER`, 없으면 기본값)을 함께 적는다 |
| L4-7 | 우아한 종료 | `time docker compose … stop web` 이 15초 안, `docker inspect` 종료 코드 0 또는 143(R-6) |
| L4-8 | stderr 예외 없음 | `pfc logs web` 에 `Error`·`unhandledRejection` 없음 |
| L4-9 | 비밀 스캔(머지 후) | main push 의 `ci` 실행에서 `secret-scan` "전체 이력" 단계 성공, 로그의 `commits scanned`·`no leaks found`(R-10) |
| L4-10 | 상류 재해석 연습(로컬 대체 불가 — 비어 있음) | 로컬 `verify:local` 은 nginx 가 없어 이 확인을 대신하지 못한다. R-2 는 PR CI `config-check` 의 재해석 시험이 먼저 판정한다. 운영에서는 L4-2b 통과 뒤 `pfc up -d --force-recreate api web` → healthy 대기 → **proxy 를 건드리지 않고** 20초 뒤 `bun run live:check …` 1회 통과(502·503 없음)(R-2). 이 PC 의 이번 런은 하지 않았다 — 대기 |
| L4-11 | 자원 상한이 실제로 걸림 | ① `docker info` 의 `Cgroup Driver: systemd`·`Cgroup Version: 2` ② `cgroup.controllers` 에 `memory pids` ③ `docker inspect -f '{{.Name}} {{.HostConfig.Memory}} {{.HostConfig.PidsLimit}}'` 가 다섯 컨테이너 모두 0 이 아님 ④ L4-2 직후 `docker stats --no-stream` 의 메모리 사용량 기록(상한 대비)(R-9) |
| L4-12 | 로그 회전이 실제로 걸림 | `docker inspect -f '{{.Name}} {{.HostConfig.LogConfig}}'` 가 다섯 컨테이너 모두 `json-file` + `max-size:20m max-file:10` |

### 7-1. 로컬 사전 확인 — `bun run verify:local`

운영에 올리기 전에 이 PC 에서 같은 출처 스택을 일회용으로 띄워 보는 도구다(L3). 운영 서버에는 접속하지 않는다.

```
bun run verify:local [--only a,b] [--skip a] [--images] [--hold] [--check-fresh] [--base-commit <sha>] [--out <dir>]
```

- **단계**: preflight → isolation → l1(typecheck·lint·arch) → l2(루트 `bun test`) → db → stack → live → browser → (images, `--images` 를 줄 때만) → teardown. 보고서는 `.local-verify/report.md`(사람용)·`report.json` 이다.
- **무엇을 띄우나**: WSL docker 의 일회용 Postgres(compose 프로젝트 `pf-localverify`, 호스트 **55434**)와 api·worker·web, 같은 출처 개발 proxy(`scripts/dev-proxy.ts`, `localhost:8080`). **사람의 dev DB(55432)는 건드리지 않는다.** 웹은 `HOSTNAME=127.0.0.1` 로 뜬다. 끝나면 프로세스·포트·compose 프로젝트·볼륨을 모두 지운다.
- **`--base-commit <sha>`**: 격리 검사(로그인 경로 보호 파일이 기준 대비 바뀌지 않았는지)는 **이 인자를 줄 때만** 돈다. 주지 않으면 isolation 은 `건너뜀` 이고 `--only isolation` 만 쳐도 종료 코드 0 이다 — 격리를 확인하려면 기준을 꼭 준다. 허용 블록(`auth-menu.tsx` 의 64-70줄)이 `6c90be8` 기준 줄 번호라 다른 기준에서는 맞지 않을 수 있다(TD-18 18-8).
- **`--images`**: WSL docker 로 server·web 이미지를 빌드해 `build.yml` 의 스모크 기준(설정 없이 세 진입점 종료 코드 78, web `/healthz` 200, `/ko` 의 CSP nonce, `docker stop -t 15` 의 시간·종료 코드)을 되풀이한다. Trivy·푸시는 하지 않는다. CI 의 web 스모크가 보는 `/` 307, `/ko` 200, 페이지 제목, `/en/v1.0` 의 CSP nonce 는 로컬 쪽에 없다(TD-18 18-12).
- **`--hold`**: 스택을 띄운 채 멈춘다. 사람이 ① 개발 OAuth App 의 콜백이 `http://localhost:8080/api/auth/github/callback` 인지 확인하고 ② 브라우저에서 로그인해 `/api/me` 의 `kind`·`isAdmin` 을 보고 ③ 로그아웃 뒤 `anonymous` 로 돌아오는지 본다. Enter 를 누르면 정리로 간다. 결과는 `report.md` 의 "사람 확인" 칸에 적는다(숫자 ID·Client ID·쿠키 값은 적지 않는다). 일회용 DB 라 로그인 흔적이 사람의 dev DB 에 남지 않는다.
- **`--check-fresh`**: 보고서가 지금 작업 트리의 결과인지만 본다(HEAD 와 작업 트리 지문 비교). 보고서를 인용하기 전에 한다. 보고서 머리의 "미커밋 변경 위의 결과" 경고를 지나치지 않는다.
- **인용할 때 주의**: 실행마다 `.local-verify/logs/` 를 비우므로 이전 실행의 로그 경로는 사라진다. browser 단계는 `docs/portfolio/screenshots/` 를 덮어쓴다(TD-18 18-10). docker 가 없는 호스트에서는 db 이후 단계가 `불가` 인 채 **종료 코드 0** 일 수 있다 — `exit=0` 만 보지 말고 단계별 행을 본다(TD-18 18-11).

### 7-2. 로컬 대체가 못 보는 것 (L4-2·L4-10)

L4-2·L4-10 의 운영 직접 `live:check` 를 위 로컬 확인으로 바꿨다. 로컬 `live` 단계는 nonce·SSR·페이지 캐시 없음·로그인 시작 302(GitHub 호스트·`redirect_uri` 일치)·쿠키 없는 로그아웃 200 은 본다. **다음은 로컬에서 비어 있다.**

| 비는 것 | 왜 못 보나 | 어디서 보나 |
|---|---|---|
| nginx 보안 헤더 6종(`Strict-Transport-Security`·`X-Content-Type-Options`·`Referrer-Policy`·`Permissions-Policy`·`Cross-Origin-Opener-Policy`·`X-Frame-Options`) | 로컬 proxy 는 nginx 가 아니라 `dev-proxy.ts` 이고 보안 헤더를 붙이지 않는다. `live` 단계가 `로컬 비대상` 으로 표시한다 | 운영 L4-2b |
| `Secure` 쿠키(`__Host-sid`) | 로컬 응답의 쿠키에는 `Secure` 속성이 없고(`live` 단계가 `로컬 비대상 — Secure 없음` 으로 표시) 이름이 `sid` 다 | 운영 L4-2b·L4-3 |
| nginx 의 경로 규칙(내부 경로 404 등) | 로컬 `internal-blocked` 통과는 `dev-proxy.ts` 가 `pf.conf` 의 규칙을 흉내 낸 결과이지 nginx 설정의 증거가 아니다 | PR CI `config-check`(`nginx -t`·응답 시험)·운영 L4-2b |
| R-2 상류 재해석 | nginx 가 없다 | PR CI `config-check`, 운영 L4-10 |

`limit_req` 도 로컬에 없다(R-7·R-8 은 운영 L4-6 몫).

**첫 기동에서 먼저 볼 것**: api 가 healthy 인데 사이트의 `/api/*` 가 502 면 R-1(api 의 바인드 주소)을 의심한다. `pfc exec proxy wget -qO- http://api:3001/readyz` 로 proxy 컨테이너에서 api 에 직접 닿는지 본다.

## 8. 기록 형식

### 8-1. TD 16-6 닫힘

[tech-debt.md](../domains/tech-debt.md) 의 16-6 은 사람이 L4 로 실제 로그인한 뒤에만 닫는다. 확인하면 닫힌 항목 표에 한 행을 더한다.

| ID | 요약 | 상태 | 닫은 날짜 | 커밋 |
|---|---|---|---|---|
| TD-16 16-6 | 운영 L4 확인 — 주소 `https://qd.tail91f132.ts.net`, OAuth App 은 지금까지 쓰던 App(콜백을 운영 주소로 변경, ANSWERS A5), 이미지 `sha-<7자>`(main 커밋). GitHub 로그인 → `GET /api/me` 가 `{"kind":"user", "isAdmin":true}`(허용목록의 본인 숫자 ID) → 로그아웃 뒤 `kind:"anonymous"`. 확인 방법: 개발자 도구 Network(또는 화면의 "관리자" 표시). 확인자: 사람 | 닫힘 | YYYY-MM-DD | 기록 커밋 SHA |

숫자 ID·Client ID·쿠키 값은 적지 않는다. 확인이 실패하면 닫지 않고 16-6 행에 실패 현상(어느 단계에서 무슨 응답)을 적는다.

### 8-2. G3 재측정

- 원시 결과: `spikes/g3-next-on-bun/results/host-live-<UTC 시각>.json` — `bun run live:check https://qd.tail91f132.ts.net` 출력 그대로, 3회면 3파일.
- 메모: 같은 폴더 `host-live-<UTC>.md` — 이미지 태그, 호스트 부하(`uptime`), 기준별 PASS/FAIL/해당 없음, L4-7 의 초·종료 코드, L4-4 의 콘솔 위반 수, stderr 판정, L4-10 재해석 결과, L4-11 ④ 의 컨테이너별 메모리 사용량(상한 대비). 기준 1 은 "CI 러너(ubuntu-24.04) 빌드"라고 적는다.
- `spikes/g3-next-on-bun/results/INDEX.md` 에 행을 더하고 ADR-022 G3 행에 결과 한 줄을 적는다.

### 8-3. 공개 전 비밀 스캔

`docs/design/11-implementation-plan.md` §7.1 "A층 공개 게이트 선행 항목" 표의 FR-110 행에 전체 이력 스캔 기록을 남긴다. 2026-12-16 main `90a99fe` 실행 `49827820825` 에서 138 commits, no leaks(gitleaks 8.30.1)였다는 기록이 계획에 있다. 배포 커밋 `<SHA>` 의 main 실행 `<run id>` 결과는 머지 후 사람이 채운다. 저장소는 이 시점 이전부터 공개 상태였다. `.env.dev` 는 `.gitignore` 의 `.env.*` 로 추적되지 않아 스캔 대상이 아니다.

### 8-4. 운영 로그 → 이슈 등재 (`ops-log:issues`, 사람이 손으로 돌린다)

서버의 에러 로그를 개발 PC 로 가져와 GitHub 이슈로 올리는 수동 절차다(ANSWERS A6). 자동 수집·전송은 없다. **저장소가 공개라서 이슈 본문에 쿠키·토큰·숫자 ID·DB 주소가 실리면 안 된다** — 스크립트가 마스킹하고 마지막에 gitleaks 로 한 번 더 막지만 TD-18 18-2 가 열려 있다. 아직 한 번도 `--apply` 로 돌린 적이 없다.

1. **로그 가져오기.** 서버 `~/pf` 에서 `pfc logs --no-color --since <시각> api worker web proxy > ops.log` 처럼 파일로 받아 개발 PC 의 저장소 루트 `ops-logs/` 로 옮긴다(`scp`). `ops-logs/` 는 `.gitignore` 대상이다. 입력은 `pfc logs` 출력(`<서비스>-<n>  | ` 접두 + JSON 한 줄)이거나 접두 없는 JSON 줄이다. 후보는 앱 로그의 `error` 와 nginx 5xx 뿐이다.
2. **gitleaks 8.30.1 설치(사람).** CI(`.github/workflows/ci.yml:159-161`)와 **같은 릴리스** `8.30.1` 이어야 한다 — 스크립트가 버전이 다르면 `--apply` 를 거절한다(종료 코드 4). WSL 이면 CI 와 같은 linux_x64 자산을 받아 릴리스의 `gitleaks_8.30.1_checksums.txt` 로 체크섬을 검증한다(`ci.yml:161` 의 linux_x64 sha256 `551f6fc8…70eb`). Windows 면 같은 릴리스의 Windows 자산을 받아 같은 체크섬 파일로 검증한다. 스크립트는 PATH 의 `gitleaks` 를 먼저, 없으면 WSL(`wsl -d Ubuntu-26.04 -- gitleaks`)을 찾는다. 다른 실행 방법은 `--gitleaks "<명령>"` 으로 준다. **이 PC 에는 gitleaks 가 없어 이번 런은 설치하지 못했다 — 대기.**
3. **dry-run 먼저.** `bun run ops-log:issues ops-logs/<파일>` — `--apply` 없이 돌리면 gh 에 쓰지 않고 이슈 후보를 `새 이슈`·`댓글 갱신`·`건너뜀`·`막힘` 으로만 보여 준다. gitleaks 가 없어도 돌지만 그 경우 마지막 방어선이 빠진 결과다.
4. **라벨 만들기(사람, 한 번).** `gh label create ops-log`. 라벨이 없으면 `--apply` 가 종료 코드 3 으로 멈춘다. **이 PC 에서는 실제 gh 인증·라벨 생성을 하지 않았다 — 대기.**
5. **등재.** `bun run ops-log:issues ops-logs/<파일> --apply`. 기본은 같은 오류가 3건 이상일 때만(`--min-count`), 한 번에 최대 5건(`--max-issues`)이다. 치명 오류(`err.kind=unexpected`·`startup failed`)는 1건이어도 등재한다.
6. **종료 코드.**

| 코드 | 뜻 |
|---|---|
| 0 | 정상(등재 0건 포함) |
| 1 | 막힌 이슈가 있다(마스킹 뒤에도 비밀 모양이 남음). 해당 줄을 확인하고 원문은 이슈에 올리지 않는다 |
| 2 | 사용법 오류(인자) |
| 3 | gh 실패·라벨 없음·목록 상한(`--list-limit`, 기본 1000) 도달 |
| 4 | `--apply` 인데 gitleaks 를 쓸 수 없다(없음·버전 다름) |

7. **재발 규칙.** 같은 지문(`[fp:<12자>]`)의 **열린** 이슈가 있으면 새 이슈 대신 댓글을 단다. 같은 입력이 이미 댓글·본문에 표식(`ops-log-input`)으로 있으면 건너뛴다. 입력 해시는 **파일 이름이 아니라 내용**으로 만든다(파일별 SHA-256 을 정렬해 다시 해시한 앞 8자) — 같은 이름에 새 로그를 받아도, 이름만 바꿔 다시 넣어도 올바르게 갈리고, 같은 로그로 `--apply` 를 다시 돌려도 댓글이 늘지 않는다. 그 지문의 이슈가 **닫혀 있으면** 새 이슈를 열고 가장 최근 닫힌 이슈를 가리킨다. 이슈 제목은 지문에 의존하므로 **정규화 규칙을 바꾸면 이미 올라간 이슈와 지문이 어긋나 중복 이슈가 생긴다**(TD-18 18-9 — 첫 등재 전에 버전을 넣는 것을 권한다).

### 8-5. 2026-12-19 운영 확인 기록

서버 qdServer(Ubuntu 24.04.5), pf 전용 rootless Docker 29.1.3(네트워크 vpnkit, 포트 builtin), compose 2.40.3, cgroup v2 + systemd(`cpu memory pids` 위임), 이미지 `sha-08c2695`(main `b98c34b`, 태그 이름은 빌드 당시 해시), Funnel `https://qd.tail91f132.ts.net` → `127.0.0.1:28080`.

| 항목 | 결과 |
|---|---|
| L4-1 컨테이너 healthy | **통과** — postgres·api·worker·web·proxy 전부 healthy(proxy 는 아래 문제를 고친 뒤) |
| L4-3 로그인 → 이름 → 로그아웃 | **통과** — 관리자로 로그인, 로그아웃 확인. iPhone 에서 내부 LAN·외부 네트워크 모두 성공(TD 16-6 닫힘) |
| L4-4 콘솔 CSP 위반 0 | **통과** — 데스크톱 브라우저 콘솔에 `Content Security Policy` 위반 없음(`Navigated to` 와 `favicon.ico` 404 만 있다). 메뉴가 "확인하는 중…" 에서 이름으로 바뀌고, 로그아웃 상태에서는 손님 이름이 새로 고침해도 유지되며(익명 세션 쿠키 7일) 같은 GitHub 계정은 같은 사용자로 로그인된다. `favicon.ico` 가 404 인 것은 사이트에 아이콘이 없어서이고 CSP 와 무관하다 |
| L4-5 보안 헤더·내부 경로 | **서버 loopback 에서만 통과** — `/` 응답에 nonce CSP·`Strict-Transport-Security`·`X-Content-Type-Options`·`Referrer-Policy`·`Permissions-Policy`·`Cross-Origin-Opener-Policy`·`X-Frame-Options`, `/healthz`·`/readyz`·`/metrics` 는 404. 공개 주소 검사(L4-2b)는 대기 |
| 세션 쿠키 | **통과** — `__Host-sid`, `Path=/`, `HttpOnly`, `SameSite=Lax`, `Secure`, `Domain` 없음 |
| L4-8 stderr 예외 | **통과** — `pfc logs web` 에 `error`·`unhandledRejection` 없음 |
| L4-9 비밀 스캔 | **통과** — main `b98c34b` 의 `ci` 성공(`secret-scan` 포함) |
| L4-11 자원 상한 | **통과** — api·worker 512MiB·256, web 1GiB·256, proxy 128MiB·128, postgres 1GiB·512 가 `docker inspect` 에 걸려 있다. 기동 직후 `docker stats`: web 46.9MiB, api 23.5MiB, worker 14.1MiB, proxy 2.2MiB, postgres 65MiB |
| L4-12 로그 회전 | **통과** — 다섯 컨테이너 모두 `json-file` `max-size:20m max-file:10` |
| L4-2b 공개 주소 `live:check` | **통과(6/6)** — nonce·ssr·no-page-cache·security-headers·session-cookie·internal-blocked 전부 통과(2026-12-19, 개발 PC 에서 공개 주소로 GET 만) |
| L4-6 realip | **통과** — (가) 공개 주소에서 한 곳이 `/api/auth/github` 를 연속 25회 요청하면 6회 `302` 뒤 `429` 이고 토큰이 6초에 하나씩 채워진다(10r/m·버스트 5). (나) 제한에 걸린 직후 `X-Forwarded-For` 를 바꾸거나 다중값을 보내도 우회되지 않는다. (다) 서버 `127.0.0.1:28080` 에서 같은 `X-Forwarded-For` 8회는 `302` 6회 뒤 `429`, 다른 값은 바로 `302`(rootlesskit 포트 전달의 출발 주소를 nginx 가 신뢰). (라) **둘째 클라이언트**: 이 PC 가 제한에 걸린 동안(02:40:50~02:42:17 UTC, 429 20회) iPhone(셀룰러)의 로그인 시작이 `02:40:58` 에 `302` 를 받았고, 이 PC 의 `302`(02:40:53·02:41:01 …)와 6초 간격을 지키지 않는 별개 요청이며 `02:41:03` 콜백 `302` 로 로그인이 끝났다. 방문자마다 제한이 따로 걸린다 |
| L4-7 우아한 종료 | **통과** — `docker stop -t 15 pf-web-1` 이 **0.15초**에 끝났고 종료 코드 **143**, `OOMKilled=false`, `pfc logs web` 에 `error`·`unhandledRejection` 없음. 다시 올린 뒤 12초 만에 `healthy`(R-6) |
| L4-10 상류 재해석 | **통과(IP 불변이라 일부)** — `pfc up -d --force-recreate api web` 뒤 `web`(02:57:33)·`api`(02:57:34)가 올라오고 `/` 가 **약 2초 뒤 `200`**, 20초 뒤 `pfc ps` 모두 `healthy`, `proxy` 시작 시각은 전후 같다(`01:49:29`). 이번 재생성은 컨테이너 IP 가 그대로(`web` 172.18.0.3·`api` 172.18.0.4)여서 **IP 가 바뀐 경우의 따라가기**는 운영에서 보지 못했고, 그 부분은 `build` 워크플로의 `squatter` 시험(R-2)이 본다. 공개 주소 `live:check` 도 통과했다 |
| 감시 관측 | 시험 동안 이 PC 가 1초마다 `/`, 3초마다 `/api/me` 를 쳤다. `web` 을 멈춰 둔 약 50초(02:56:43~02:57:33) 동안 `/` 는 `502` 가 아니라 **응답이 오지 않았고**(5초 제한 초과 8회), `/api/me` 는 계속 `200` 이었다. `web` 정지~재시작이 1초 안일 때는 끊김이 잡히지 않았다. 정지가 길면 방문자는 빈 화면에서 기다린다 — nginx 연결 대기를 줄이는 개선은 [TD-17](../domains/tech-debt.md) 17-11 |
| 재부팅 후 복귀 | **통과(마지막 회차)** — 서버를 4~5회 재부팅했다(횟수·시각 기록 없음). 마지막 부팅에서 **손대지 않고** `pf` rootless 데몬(`linger`)이 `active`, 컨테이너 5개 전부 `healthy`, Funnel `Funnel on`·`127.0.0.1:28080` 유지, 공개 주소 `live:check` 6/6, 로그인 없이 `certification-server` 도 올라왔다. root 데몬은 `gitea28`·`jenkins`·`MySQL`·`portain`·`gallant_lewin` 이 복귀했고 `gitea-compromised` 는 `Exited` 그대로였다. 감시 기록(5초 간격)의 끊김은 마지막 회차 `03:48:16`~`03:49:52` UTC(**약 1분 40초 이하**)이고, 그 앞 `03:40:06`~`03:46:40`(약 6분 30초)은 연달은 재부팅이 겹친 것이라 한 번의 시간으로 쓰지 않는다. 이전 회차들의 복귀 상태는 확인하지 못했다. `mdmonitor` 만 실패 상태로 남았다([TD-18](../domains/tech-debt.md) 18-16) |
| G3 (Next 16.4.5 on Bun 1.4.4) | 운영 컨테이너에서 기동·SSR 응답·로그인 화면 동작(8-2 의 수치 측정은 하지 않았다) |

**기동 중 부딪힌 것(R-21).** `proxy` 가 `unhealthy` 였다: nginx 는 떠 있는데 8080 을 열지 않았고 `nginx -T` 에 서버 블록이 없었다. `curl --create-dirs` 가 만든 `infra/nginx/conf.d` 가 `750` 이라 컨테이너의 nginx(uid 101 = 호스트의 subuid)가 `pf.conf` 를 읽지 못해서였다(`nginx.conf` 는 파일 마운트라 읽혔고 `nginx -t` 는 통과했다). `chmod 755 ~/pf/infra/nginx/conf.d` 후 `pfc restart proxy` 로 해결했다.

**콜백 주소를 다시 열면 `oauth_state_invalid`(2026-12-19).** iPhone Safari 에서 `/api/auth/github` 를 주소창에 직접 입력하면 방문 기록에 남은 콜백 주소(`.../api/auth/github/callback?code=…&state=…`)로 자동완성되어 JSON 오류 `400` 이 보였다. 서버 로그에서 그 `400` 앞에는 시작 요청이 없었고, 시작 요청(사이트의 "GitHub로 로그인" 버튼)으로 한 로그인은 로그아웃 직후 재로그인까지 모두 성공했다. 서버의 상태 쿠키 왕복은 공개 주소에서 가짜 `code` 로 확인했다(올바른 쿠키·`state` 는 검사를 통과, 틀리거나 없으면 `400`). 사용자에게 JSON 을 그대로 보이는 것은 [TD-17](../domains/tech-debt.md) 17-11 의 콜백 실패 화면 항목이다.

**U0 호스트 점검(2026-12-19, 사람이 한 것).** root crontab 없음, `/etc/cron.d` 는 Ubuntu 기본, 로그인 기록에 낯선 계정·외부 IP 없음. `0.0.0.0` 로 대기 중인 기존 서비스: 호스트 MySQL 3306(방화벽 허용), Docker 게시 포트 50000·18080·6500·3000·13306·9000, Samba 139·445, `xrdp` 3389, 호스트 nginx 80, SSH 22. `firewalld` `public` 이 허용한 것은 ssh·22·80·3306·9001·2222·9000·50000·6500 이다. `gitea-compromised`(Exited) 컨테이너가 남아 있다. Funnel 은 `127.0.0.1:28080` 만 노출하므로 이 서비스들을 더 열지 않는다. 정리는 [TD-18](../domains/tech-debt.md) 18-15. 원격 데스크톱(`chrome-remote-desktop@quadrature`·`xrdp`)은 같은 날 제거했다. `gitea-compromised`·`act_runner` 는 재시작 정책이 `always` 라 재부팅하면 올라오므로 `docker update --restart no` 로 바꿨다(`act_runner` 는 재부팅 뒤 종료 코드 1 로 재시작을 반복해 멈췄고, 재부팅 뒤에도 `gitea-compromised` 는 `Exited` 였다). 로그인에 의존하던 tmux 의 `CertificationServer`(`127.0.0.1:9100`)는 이 저장소 밖의 `certification-server` systemd 서비스로 옮겼다.

**아직 하지 않은 것.** 개발 PC 루트 `.env` 삭제(U4b).

### 8-6. 2026-12-24 업데이트와 첫 백업

이미지를 `sha-08c2695` 에서 `sha-d0864ef`(main `d0864ef`)로 올렸다. compose·nginx 설정은 바뀌지 않아 백업 스크립트와 환경 견본만 새로 받았다. 되돌릴 태그는 `sha-08c2695` 다.

| 항목 | 결과 |
|---|---|
| 업데이트 | `api`·`worker`·`web` 이 새 이미지로 healthy, `/nginx-health` 200, 공개 주소 `/`·`/api/me` 200 |
| 첫 백업(`--backup-only`) | 성공. `/raid/pf-backup/pre-migrate/` 에 `.dump.age`·`.sha256` |
| 복원 확인(개발 PC WSL, `postgres:18-alpine` 일회용 컨테이너) | sha256 일치, `pg_restore` 종료 0, 사용자 수 1 = 운영 1, `request_key` 0행 |
| `0001` 적용 | 40자 초과 0건 → 직전 백업 → `migrate` 성공, `user_account_display_name_length_check`(`<= 40`) 확인 |
| 업데이트 뒤 GitHub 로그인·로그아웃 | 잘 됨(2026-12-24, 사람이 확인해 알려 줌) |

**부딪힌 것.** ① 개발 PC 의 `age` 1.4.0 이 만든 `age1pq1…` 공개키를 서버의 1.1.1 이 `age-plugin-pq` 를 찾다가 실패했다. 스크립트가 `migrate` 전에 멈췄고 파일은 남지 않았다. `-pq=false` 키로 바꿨다. ② `pf` 셸에서 `sudo` 를 치면 `password for pf` 를 묻고 통과할 수 없다.

### 8-7. 2026-12-28 업데이트 — 방명록(서버·화면) 첫 배포

이미지를 `sha-d0864ef` 에서 `sha-b011c09`(main `b011c09`)로 올렸다. 5절의 업데이트 절차와 5-0-1 을 따랐고, U4 의 8개 파일을 `b011c09` 로 다시 받았다. 되돌릴 태그는 `sha-d0864ef` 다. 그 이미지로 되돌리면 [TD-21](../domains/tech-debt.md) 의 Elysia 취약점이 다시 돌아온다.

| 항목 | 결과 |
|---|---|
| 직전 백업·마이그레이션 | 백업 성공(`pre-migrate/pf-20261227T191019Z.dump.age`) → `db:migrate: 적용 events, guestbook, identity` |
| 기동 | `pfc up -d` → `pfc restart proxy`. 3분 뒤 `api`·`postgres`·`proxy`·`web`·`worker` 모두 healthy |
| 공개 주소 | `/` 307, `/ko/guestbook`·`/en/privacy`·`/api/entries` 200, `/healthz` 404, `/favicon.ico` 200. `live:check` 통과(개발 PC 에서 GET 만) |
| 서버 렌더 | `web` 로그의 `guestbook prefetch failed` 0건 |
| 방명록 글(사람이 확인) | 손님 글 1건, GitHub 로그인 글 1건이 목록에 나옴(19:12·19:13 UTC) |
| DB 크기 | 9246 kB(글 2건을 쓰기 전후의 어느 시점인지는 가르지 않는다) |
| 디스크 여유 | `/raid` 1.8T, 루트 116G |

**공개일 2026-12-28.** 보관 정리([TD-23](../domains/tech-debt.md) 23-1) 기한은 **2027-01-27** 이다.

**부딪힌 것.** `quadrature` 셸에서 시작하면 `~/pf/.env` 가 없다(`pf` 셸은 5-1 절 4번처럼 연다). `pf` 셸에는 `pfc` 별칭이 이미 있어 같은 이름의 함수를 정의하면 문법 오류가 난다.

**배포 뒤 추가 확인(사람).** 표시 이름을 `1985jwlee` 에서 `jwlee` 로 바꾸자 머리글과 작성 폼에 반영됐고, 먼저 쓴 글의 이름은 그대로였고(작성 시점 이름을 남기는 설계), 바꾼 뒤에 쓴 글은 새 이름으로 등록됐다. 한국어·영어 전환도 정상이었다.

**확인하지 않은 것.** 콘솔 CSP 위반, 스크린리더·400% 확대·터치(5-0-1 의 L4 목록).

### 8-8. 2026-12-29 업데이트 — 병합 캐시와 웹 버그 수정(#61)

이미지를 `sha-b011c09` 에서 `sha-5001b40`(main `5001b40`)으로 올렸다. `b011c09` 이후 `infra/`·`packages/db/` 가 바뀌지 않아 U4 파일은 다시 받지 않았고 proxy 도 재시작하지 않았다. 되돌릴 태그는 `sha-b011c09` 다.

| 항목 | 결과 |
|---|---|
| 직전 백업·마이그레이션 | 백업 성공(`pre-migrate/pf-20261229T071358Z.dump.age`) → `db:migrate: 적용 events, guestbook, identity`(새 마이그레이션 없음) |
| 기동 | `pfc up -d` 직후 `pfc ps` 에서 `api`·`postgres`·`proxy`·`web`·`worker` 모두 healthy |
| 공개 주소(개발 PC) | `live:check` 7개 항목 통과, `/ko/no-such` 제목 "페이지를 찾을 수 없습니다 · portfolio" |

**배포 뒤 추가 확인(사람, 2026-12-29).** 브라우저 화면(`/ko/guestbook`), 로그인·로그아웃, 기동 뒤 로그를 모두 확인했고 수정 사항이 반영됐다고 알려 줌.

## 9. 알려진 한계

이 런북으로 올리는 사이트의 화면은 로그인·로그아웃, 방명록(조회·작성), 표시 이름 변경, `/privacy` 까지다(ko·en). 실시간·관측·매일 백업, 정적 대체 페이지, 자동 배포는 없다(백업은 마이그레이션 직전에만 뜬다)([TD-17](../domains/tech-debt.md)). `audit`·Trivy 가 웹 의존(`next`·`react`)의 취약점 공지로 막히면 `next` 패치 업데이트 PR 을 먼저 머지한다(TD-17 17-9).

**사람 몫이고 아직 하지 않은 것 (2026-12-19 기준 — 운영 로그인·로그아웃은 8-5절, 나머지는 대기):**

| 일 | 어디 | 상태 |
|---|---|---|
| 개발용 OAuth App 콜백(`http://localhost:8080/api/auth/github/callback`) 확인 — `verify:local --hold` 로 실제 GitHub 로그인 왕복 | 개발 PC·브라우저 | 대기 — 보고서의 "사람 확인" 칸이 비어 있다 |
| gitleaks 8.30.1 설치(8-4절) | 개발 PC(WSL 또는 Windows) | 불가 — 이 PC 에 없다 |
| gh 라벨 `ops-log` 생성·실제 `gh` 인증으로 `--apply`(8-4절) | 개발 PC | 대기 — 실제 gh 로 돌려 본 적 없다 |
| GitHub Actions 첫 실행(`config-check`·`nginx-scan`·`image`·`ci`) | GitHub | 대기 — PR·main 에서만 볼 수 있다(리스크 R-2·R-3·R-10·R-11·R-19) |
| 운영 L4 | 서버·휴대폰 | **전부 완료**(L4-1~L4-12, 재부팅 후 복귀까지 — 8-5절). 남은 것은 U4b 의 `.env` 삭제뿐 |
