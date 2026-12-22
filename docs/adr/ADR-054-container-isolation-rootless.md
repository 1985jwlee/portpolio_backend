# ADR-054: 컨테이너 격리는 rootless Docker를 기본으로 한다(S0-8)
- 상태: Accepted
- 날짜: 2026-11-13
- 구현: 2026-12-22 기준 운영에 적용했다. 2026-12-19에 서버에 전용 사용자 `pf`의 rootless 데몬을 설치했고([런북](../design/19-live-deploy-runbook.md) 5-1절), 운영 compose(`infra/compose/compose.live.yaml`)가 결정 2의 강화 옵션과 예외를 그대로 쓴다. 사설 대역 송신 차단은 아직 확인하지 못했다.
- 근거: design/10 §5 '집 PC 침해 피해 범위 한정'(데몬 층) · design/11 S0-8 · ADR-033(공유 호스트) · ADR-050(증거 규칙)
- 증거: [`spikes/s0-8-rootless/ENV.md`](../../spikes/s0-8-rootless/ENV.md)(스크립트·결과·환경, 호스트 1회 시험), 운영 설치와 확인 기록은 런북 5-1절·8-5절
- 관련 문서: [design/10-security.md](../design/10-security.md) §5 · [design/11](../design/11-implementation-plan.md) S0-8

## 맥락
design/10은 컨테이너의 root가 호스트 root로 이어지지 않게 하려고, S0-8에서 `rootless Docker`와 `userns-remap` 가운데 하나를 고르라고 했다. 기본값 제안은 rootless였다. 호스트는 Ubuntu의 `docker.io` 29.1.3 root 데몬을 쓰고 있고, 그 위에서 Jenkins·Gitea·MySQL 등이 같이 돈다.

## 결정
1. **pf 서비스는 rootless Docker(전용 사용자 데몬)에서 돌린다.** 호스트 root 데몬과 분리하고, 기존 서비스는 건드리지 않는다. `userns-remap`은 데몬 설정을 바꿔 공유 서버의 모든 컨테이너에 영향을 주므로 쓰지 않는다.
2. **compose 기본 강화**(`cap_drop: [ALL]`, `no-new-privileges`, `read_only`)를 걸고, 서비스별로 아래 예외를 둔다(한 번 실측).

| 이미지 | `cap_drop: [ALL]`만 걸었을 때 | 예외(이걸 더해야 뜬다) |
|---|---|---|
| Bun(`oven/bun:1.4.4`) | 뜬다 | 없음. `tmpfs /tmp`만 있으면 된다 |
| nginx 1.30 | **실패**(`chown` 불가) | ① `cap_add: CHOWN, SETUID, SETGID, DAC_OVERRIDE, NET_BIND_SERVICE`, 또는 ② `user: 101` + 8080 포트 + pid·임시 경로를 `/tmp`로 두면 cap을 더하지 않고 뜬다 |
| Postgres 18 | **실패**(`/var/lib/postgresql/18` 생성 불가) | `cap_add: CHOWN, SETUID, SETGID, DAC_OVERRIDE, FOWNER` + `tmpfs /var/run/postgresql` + 데이터 볼륨 |

   운영 compose는 이 표대로다. api·worker·web은 강화 옵션에 `tmpfs /tmp`만 더했고(web은 Next 캐시 경로도 tmpfs), nginx는 ②안(`user: "101:101"`, `listen 8080`, `pid /tmp/nginx.pid`)이며, Postgres는 표의 cap 다섯 개와 tmpfs를 되돌렸다.
3. **호스트 설정 선행 조건은 셋이다.** ① `uidmap` 패키지, ② `loginctl enable-linger`, ③ **Ubuntu 24.04는 `kernel.apparmor_restrict_unprivileged_userns=1`이라서 `rootlesskit`용 AppArmor 프로필(`userns,`)이 필요하다(sudo 1회).** sysctl을 통째로 끄면 서버 전체의 제한이 낮아지므로 권하지 않는다.
   - 2026-12-19 운영 설치에서는 하나가 더 필요했다. `pf` 셸을 `sudo -iu pf`로 열면 사용자 systemd 세션이 없어 `systemctl --user`가 실패한다. 그래서 `systemd-container` 패키지의 `machinectl shell pf@`로 연다(런북 5-1절 4번).
4. **포트 제약**: rootless는 호스트의 1024 미만 포트를 게시하지 못했다(`-p 127.0.0.1:80:80` 시작 실패). 공개 진입(80/443)은 기존 경로(Tailscale Funnel → 높은 포트의 nginx)가 이미 높은 포트라 영향이 작다. 실제 게시는 `127.0.0.1:28080`이다(ADR-033). **호스트 80/443을 직접 쓰는 구성이라면 따로 조치해야 한다.**

## 근거와 한계
처음 시험(2026-11-13)은 호스트 1회, 기동 확인까지였다. 그때 남긴 한계와 지금 상태는 이렇다.

| 항목 | 2026-11-13 시험 | 2026-12-22 상태 |
|---|---|---|
| 실제 앱과 compose 전체 | 시험하지 않음 | 운영 compose로 다섯 서비스가 healthy다(런북 8-5절 L4-1) |
| 재부팅 후 유지 | 시험하지 않음 | 확인했다. 재부팅 뒤 손대지 않고 rootless 데몬(linger), 컨테이너 다섯 개, Funnel이 돌아왔다(런북 8-5절, 마지막 회차 기준) |
| 장시간 운영 | 시험하지 않음 | 2026-12-19부터 운영 중이다. 장시간 안정성을 따로 잰 기록은 없다 |
| 사설 대역 송신 차단 | 확인하지 못함 | 아직 확인하지 못했다. design/10의 호스트 방화벽 층은 이 결정으로 달성되지 않는다 |
| 설치 바이너리 무결성 | Docker 공식 정적 바이너리. 체크섬을 따로 대조하지 않음(TLS만 믿음) | 운영 설치에서 받은 두 파일의 sha256을 런북 5-1절에 기록했다. 공식 체크섬이 없어 대조는 하지 못했다. 설치한 버전은 29.1.3이다 |

- 시험 설치는 모두 지웠고 AppArmor 프로필 파일만 남겼다. 그때는 호스트 무결성 점검 전이었다. 점검(U0)은 2026-12-19에 사람이 했고, 정리할 것은 TD-18 18-15에 있다.
- 운영하면서 새로 드러난 것도 있다.
  - 읽기 전용으로 bind mount한 디렉터리가 750이면, 컨테이너의 nginx(uid 101, 호스트에서는 subuid)가 읽지 못해 서버 블록 없이 뜬다. `chmod 755`로 풀었고 런북 U4에 넣었다(R-21).
  - rootlesskit 포트 드라이버 `builtin`에서도 nginx가 Funnel이 넘긴 클라이언트 IP를 받는다(R-7, 런북 L4-6).
  - 메모리·pids 상한은 rootless 데몬에서도 걸린다(R-9). CPU 상한은 compose에 걸지 않았다(TD-17 17-10 ①). TD-17은 rootless가 기본으로 `cpu` 컨트롤러를 위임하지 않는다는 이유를 들었지만, 2026-12-19 서버 기록에는 `cpu memory pids`가 위임된 것으로 나와 있어 다시 볼 여지가 있다(런북 8-5절). 같은 기록에 `cpuset`은 없으므로, ADR-033 결정 2가 analysis-worker에 거는 `cpuset` 분리는 rootless 데몬에서 그대로 걸리지 않을 수 있다.

## 되돌리는 조건
rootless에서 pf 서비스가 필요한 기능(낮은 포트, 특정 네트워크 모드, 성능 등)을 낼 수 없을 때, 또는 AppArmor 프로필 운영이 부담스러울 때. 그때 `userns-remap`은 전용 호스트가 생기면 다시 본다.

## 개정 이력
- 2026-11-13: S0-8 호스트 시험 결과로 Proposed로 추가했고, 같은 날 사용자가 받아들여 Accepted가 됐다. 결정 1~4와 함께 '근거와 한계'의 미시험 항목(사설 대역 송신 차단, 재부팅 후 유지, 실제 compose)도 수용했다.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 내용상 고친 것: ① '근거와 한계'를 표로 바꾸고, 2026-12-19 운영 설치·확인 결과(런북 5-1절·8-5절)로 실제 compose와 재부팅 후 유지 항목을 고쳤다. ② 운영 compose가 결정 2의 어느 안을 쓰는지 적었다. ③ 운영 설치에서 더 필요했던 `machinectl`(런북 5-1절)과 새로 드러난 R-21·R-7·R-9, CPU 상한 현황(TD-17 17-10 ①)을 적었다. 앞뒤 점검: 위임 목록에 `cpuset`이 없어 ADR-033 결정 2의 코어 분리와 부딪칠 수 있다는 점을 적었다(런북 8-5절).
