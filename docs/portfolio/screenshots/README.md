# 사이트 화면 스크린샷 — 촬영 조건과 다시 찍는 법

이 폴더의 PNG 3장은 포트폴리오 소개용이다. `apps/web` 을 실제로 빌드해 Edge 로 찍었지만 **`/api/me` 응답은 고정값으로 가로챈 것**이라, 실제 GitHub 로그인 왕복을 찍은 화면이 아니다. 로그인이 운영에서 되는지는 [배포 런북](../../design/19-live-deploy-runbook.md) L4-3 이 판정한다(2026-12-18 기준 운영 확인 대기).

설계 단계의 화면 목업과 그 스크린샷(`docs/design/ui/screenshots/`, [시각 디자인 6절](../../design/15-visual-design.md))은 따로 있고 이 폴더와 섞지 않는다. 목업은 구현이 따라갈 기준이고, 이 폴더는 구현된 화면이다.

## 파일

| 파일 | 장면 | 가로챈 `/api/me` | 가림 |
|---|---|---|---|
| `home-anonymous.png` | 비로그인 홈(`/` → `/ko`) | `{kind: "anonymous", displayName: "손님-0000", isAdmin: false}` | 없음 |
| `home-signed-in.png` | 로그인 후 홈 | `{kind: "user", displayName: "홍길동", isAdmin: false}` | 이름 칸(`.auth-menu > span:first-child`) |
| `login-error.png` | 로그인 취소 뒤 안내(`/?loginError=user_denied` → `/ko`) | 비로그인과 같음 | 없음 |
| `manifest.json` | 촬영 기록 | — | — |

이름 "홍길동" 은 가짜이고 이름 칸은 촬영 때 가린다. 고정값의 출처는 `scripts/screenshots.ts` 의 `ME_ANONYMOUS`·`ME_SIGNED_IN` 이다. 모양은 `apps/web/src/lib/me.ts` 의 `parseMe` 가 받는 계약과 맞춰 둔 것이고, 스크립트가 그 파일을 import 하지는 않는다.

## 촬영 조건

- 도구: `playwright-core 1.66.1`(`package.json`) 과 **이 PC 에 설치된 Edge**(`channel: msedge`, headless). 브라우저 설치 명령은 부르지 않는다. Edge 가 없으면 촬영이 실패한다.
- 화면 크기 1280×800, 배율 1, 로케일 `ko-KR`, 시간대 `Asia/Seoul`, 라이트 테마, 모션 축소.
- 장면마다 기대 문구가 보여야 찍는다(`GitHub로 로그인`·`로그아웃`·`GitHub 로그인을 취소했습니다.`). 15초 안에 안 보이면 실패한다.
- 장면마다 콘솔의 CSP 위반 수를 세어 `manifest.json` 에 남긴다(현재 기록은 3장 모두 0).
- Bun 으로 실행한다(Node 로 우회하지 않는다).

## 다시 찍기

UI 가 바뀌면 다시 찍는다. 화면이 바뀐 커밋에서 이 폴더의 PNG 가 낡은 채 남지 않게 한다.

```
# 먼저 apps/web 에서 build 를 해 두어야 한다(.next/standalone 이 필요하다)
bun run screenshots                # 웹을 127.0.0.1:3000 에 스스로 띄우고 찍은 뒤 반드시 닫는다
bun run screenshots --base http://localhost:8080   # 이미 떠 있는 같은 출처 스택을 찍을 때
```

`--base` 없이 실행하면 3000 포트가 비어 있어야 한다. 다른 서버가 잡고 있으면 실행을 멈춘다. 인자 형식이 틀리면 종료 코드 2 다.

## `manifest.json` 읽는 법

| 칸 | 뜻 |
|---|---|
| `head` | 촬영 때의 HEAD 짧은 SHA |
| `dirty` | 커밋 안 된 변경이 있는 채로 찍었는가. `true` 면 `head` 만으로는 이 화면을 만든 코드를 특정하지 못한다 |
| `fingerprint` | 작업 트리 파일 내용 전체의 해시. 이 도구가 쓰는 산출물(`.local-verify/`·`.pipeline-dev/`·`.claude/kb/`·`graphify-out/`·`ops-logs/`·이 폴더)은 뺀다 |
| `capturedAtUtc`·`edgeVersion`·`bunVersion` | 촬영 시각과 도구 버전. `capturedAtUtc` 때문에 다시 찍으면 `manifest.json` 은 항상 바뀐다 |
| `note` | 고정 응답이라는 사실을 적은 문구 |

현재 기록은 `head` `3866b2a`, `dirty` `true` 다(2026-12-27 UTC 촬영, 방명록 화면 작업 중). 즉 공개 전에 커밋된 코드가 아니라 작업 중인 코드의 화면이다. 커밋한 뒤 같은 코드로 한 번 더 찍으면 `dirty: false` 기록을 남길 수 있다.

## 알려진 주의

- `bun run verify:local` 의 browser 단계도 같은 스크립트를 `--base http://localhost:8080` 으로 불러서 **이 폴더의 PNG 와 `manifest.json` 을 덮어쓴다.** 돌릴 때마다 추적 파일이 바뀌고, 장면 중간에 실패하면 PNG 일부만 새것이고 `manifest.json` 은 옛것일 수 있다. 기록은 [TD-18](../../domains/tech-debt.md) 18-9 이다.
- 이 화면들은 L3(로컬 대역) 증거이고 L4(운영) 증거가 아니다.
