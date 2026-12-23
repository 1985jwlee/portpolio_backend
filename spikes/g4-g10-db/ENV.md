# G4·G10 측정 환경 (2026-11-10)

ADR-050 의 ‘실측’ 조건(스크립트·원시 결과·환경·커밋 해시)을 채우는 기록이다. 판정 기준은 [README.md](README.md), 결과 해석은 [tech-stack §11.1](../../docs/domains/tech-stack.md) 의 G4·G10 행.

## 측정한 곳 — 개발 PC 하나뿐
| 항목 | 값 |
|---|---|
| 장비 | [G2 ENV.md](../g2-ws-soak/ENV.md) 와 같은 개발 PC: WSL2(Ubuntu 24.04), Intel i5-12400 6코어, RAM 15GB. 이 폴더의 결과 JSON 에는 CPU·RAM·OS 가 기록되지 않아 **장비는 같은 날 같은 PC 의 G2·G14 기록을 따른다** |
| Bun | 1.4.4 (결과 JSON) |
| Docker | 29.8.0 (결과 JSON). Postgres 는 `postgres:18`, 시험마다 새 컨테이너 |
| 라이브러리 | `drizzle-orm` 0.45.4, `drizzle-kit` 0.31.11, `pg` 8.23.1 (`bun.lock` 커밋) |
| **호스트(집 서버) 재측정** | **하지 않았다.** README ‘한계’: 기능 시험이라 호스트 종속이 적다고 보지만 호스트의 Docker 는 29.1.3 으로 이 시험(29.8.0)과 다르다 |

## 실행한 시험과 코드 버전
| 시험 | 결과 파일 | 코드 커밋 | 조건 |
|---|---|---|---|
| G10 | `results/2026-11-10T08-28-41-243Z-g10.json` | `244afdc` | 기준 1~10, 3회 반복, 판정 PASS |
| G4 | `results/2026-11-10T08-44-58-882Z-g4.json` | `9a3ca98` | 기준 1~8, 3회 반복(반복마다 새 컨테이너), 판정 PASS |

- G10 의 기준 1 은 시험 전에 ‘`drizzle-kit migrate`’ 에서 ‘런타임 마이그레이터’ 로 정정했다(README ‘기준 정정 기록’, G10 결과가 하나도 없던 시점).
- 결과 JSON 의 `commit` 은 저장소에 실제로 있는 커밋이다.

## 한계
- 호스트가 아니다. ‘개발 PC 에서 이 기준으로 문제를 찾지 못했다’이지 호스트에서의 합격이 아니다.
- `postgres:18` 한 이미지·한 마이너, pgbouncer 같은 중간 계층 없음. 부하 성능은 이 시험의 대상이 아니다.
- 관찰 8(적용된 마이그레이션 파일을 고쳐도 오류·변경 없음)은 판정이 아니라 기록이며, 대응은 CI `migration immutable` 이다(design/09).

## 호스트 재측정 (2026-11-11 실행, 2026-11-12 기록)
호스트(집 서버 qdServer): Xeon Bronze 3204 6코어 1.9GHz, Ubuntu 24.04, 커널 6.8.0-149(재부팅 후), Docker 29.1.3, Bun 1.4.4(`oven/bun:1.4.4` 컨테이너), 소스 커밋 `ea1b131`. 서버에 코드를 두지 않고 `spikes/host-remeasure/run.sh` 로 컨테이너에서 실행했다. 원시 결과: `spikes/host-remeasure/results/`(커밋 `b180479`). 개발 PC 결과와 교차 비교하지 않는다 — 합격/불합격만 말한다.
- **G4: PASS** — 기준 1~7 이 3회(반복마다 새 컨테이너) 모두 통과, 기준 8 통과. `host-remeasure/results/g4-g10-db/2026-11-11T12-46-12-148Z-g4.json`
- **G10: PASS** — 기준 1~7·1b·10 이 3회 모두 통과. `…/2026-11-11T12-46-32-199Z-g10.json`
- 한계: 이 결과 JSON 에는 loadavg 가 없다. 시험 도중 호스트의 다른 서비스(gitea·jenkins·MySQL 등)가 돌고 있었다.
