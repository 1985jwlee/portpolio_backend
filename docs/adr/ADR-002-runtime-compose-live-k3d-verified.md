# ADR-002: 라이브는 Docker Compose, K8s는 로컬 k3d 검증본
- 상태: Accepted
- 날짜: 2026-11-03
- 구현: 2026-12-22 기준 라이브 쪽만 일부 구현했다. 집 PC에서 Compose(`infra/compose/compose.yaml` + `compose.live.yaml`)로 postgres·api·worker·web·proxy를 띄워 2026-12-19부터 공개 중이다. `ws-gateway`·prometheus·grafana는 아직 없고(S4·S7), k3d 매니페스트는 S8-5에서 만든다.
- 근거: 원 계획안 모순 #6·#7, Phase 0·4 / 명세 NFR Scalability, AC-014 / 인터뷰 R9-Q2

## 맥락
원 계획안은 K8s(Gateway API·HPA·PDB)로 프로덕션화를 증명하려 했다. 명세는 **완전 무료로 상시 공개**(집 PC 단일 호스트, Oracle 미추진)를 제약으로 둔다. 무료 자원에서 K8s 컨트롤 플레인 오버헤드까지 상시 감당하기는 부담이 크다(실측은 아직 없다). 또 원 계획안 기록에 따르면 커뮤니티 ingress-nginx는 2026-03에 retire되어 더는 패치가 나오지 않는다.

## 결정
- **라이브**: Docker Compose 한 벌. 백엔드와 web 모두 집 PC에서 뜬다. 다른 호스트로 옮기게 되면(선택적 후속, 지금은 추진하지 않음) 차이는 오버라이드 파일로만 둔다.
- **K8s**: 같은 컨테이너 이미지를 **로컬 k3d**에 배포해 검증하는 매니페스트를 유지한다. 외부 진입은 **Gateway API(HTTPRoute)** 로 하고 ingress-nginx는 쓰지 않는다.
- 라이브와 k3d는 **같은 이미지**를 쓴다. 환경 차이는 설정으로만 흡수한다.

## 설계 상세

### Compose 구성(라이브)
| 서비스 | M1 | 비고 |
|---|---|---|
| `proxy` | O | 경로 라우팅(`/`, `/api`, `/ws`, `/grafana`)과 원 접속 주소 정규화를 맡는다. `/grafana/`는 사이트(443)의 `server` 블록이 아니라 Grafana 출처(Funnel 8443 → `127.0.0.1:28081`)용 별도 `server` 블록에 두고 허용 경로만 넘긴다(F17 §8.4·§9.3, ADR-007·033). 제품은 **nginx**다(ADR-022, 관문 G7). 공식 이미지 `nginx:1.30-alpine`에 `realip`가 들어 있어 따로 빌드하지 않고 digest로 고정해 쓴다. 집 PC 경로에서는 호스트의 `tailscale funnel`이 이 컨테이너의 평문 로컬 포트(`127.0.0.1:28080`)로 프록시한다. TLS는 Funnel이 PC에서 끝내므로 nginx는 TLS 없이 받는다. TLS 종료는 Oracle 경로에서만 필요한데, 그 경로는 선택적 후속이라 추진하지 않는다. 클라이언트 IP는 Funnel이 넣는 `X-Forwarded-For`를 `realip`로 받는다(ADR-051 결정 3, 운영 확인 2026-12-19 [런북](../design/19-live-deploy-runbook.md) L4-6). K8s 검증본에서는 Gateway API가 이 역할을 맡는다. 2026-12-22 기준 구현된 경로는 `/`와 `/api`뿐이고 `/ws`·`/grafana`는 해당 기능과 함께 더한다(TD-17 17-11) |
| `web` | O | Next.js. 운영 중(최소판) |
| `api`, `ws-gateway`, `worker` | O | ADR-001, 같은 이미지. `api`·`worker`는 운영 중이고 `ws-gateway`는 S4 |
| `migrate` | O | 같은 이미지로 마이그레이션을 한 번 돌리고 끝나는 도구 서비스(`profiles: ["tools"]`). 배포 때 `run --rm migrate`로 부른다 |
| `postgres` | O | 볼륨 필수. 운영은 digest로 고정 |
| `prometheus`, `grafana` | O | ADR-007, 컨테이너 2개 추가. S7에서 만든다 |
| ~~`cloudflared`~~ | 폐기 | ~~Cloudflare Tunnel~~. **도메인을 사지 않기로 해서 폐기했다(2026-11-05).** 노출은 호스트의 Tailscale Funnel(ADR-003)이고 compose 서비스가 아니다 |
| `redis` | 후속 | 재고 선점(ADR-010·038)과 전달 계층(ADR-031, ADR-006을 대체) 후보. compose 프로필 `redis`로 정의만 해 두기로 했지만(ADR-024) 지금은 정의도 없다 |

파일 구성은 처음에 `compose.yml`(공통) + `compose.home.yml`로 잡았다. 실제로는 아래 셋이다.

- `compose.yaml`: 공통 정의. 지금은 postgres 하나다.
- `compose.dev.yaml`: 개발 오버라이드. 호스트 포트를 연다.
- `compose.live.yaml`: 운영 오버라이드. api·worker·web·proxy·migrate를 얹고 강화 옵션(ADR-054)과 자원 상한(ADR-033)을 건다.

운영 명령은 `docker compose --env-file .env -f infra/compose/compose.yaml -f infra/compose/compose.live.yaml`이다. `compose.oracle.yml`(Arm 플랫폼·자원 차이)은 선택적 후속이라 만들지 않는다.

### K8s 검증본(k3d)
2026-12-22 기준 매니페스트는 아직 없다(S8-5, `infra/k8s/` 예정).

- 매니페스트 디렉터리를 따로 두고 `Deployment`를 엔트리포인트별로 나눈다.
- 진입은 `Gateway` + `HTTPRoute`(`/api`, `/ws`, `/` → web)다. 구현체는 **Envoy Gateway**(Gateway API v1.7)로 한다. k3d에서 WebSocket 라우팅이 되는지는 관문 G8 로컬 실측에서 통과했고, S8-5에서 매니페스트와 함께 다시 본다(ADR-022).
- 검증 항목: readiness/liveness probe, `PodDisruptionBudget`, 롤링 업데이트 중 소켓 재접속(ADR-014), HPA 동작.
- 이 환경은 **검증용**이다. README에 라이브가 K8s 위에서 도는 것처럼 쓰지 않는다.

### 메모리 예산
무료 자원 한도 대비 컨테이너 합계는 **구현한 뒤 측정해서** 채우기로 했다. 첫 기록은 2026-12-19 최소판 기동 직후의 `docker stats` 한 번이다(web 46.9MiB, api 23.5MiB, worker 14.1MiB, proxy 2.2MiB, postgres 65MiB, [런북](../design/19-live-deploy-runbook.md) 8-5절 L4-11). 부하가 없는 상태의 한 번이라 예산 수치로 쓰지 않는다. 예산 규칙과 추정은 ADR-033에 있다.

## 대안과 기각 이유
- **Oracle에 k3s로 라이브 운영**: 가입에 카드가 필요하다는 보고, 유휴 회수 정책, 계정 종료 사례가 있다. 제한된 메모리 안에 K8s 오버헤드까지 넣어야 한다.
- **단일 유료 VPS + k3s(원 계획안)**: "완전 무료, 카드 불필요" 제약과 맞지 않는다.
- **Compose만 쓰기**: HPA·PDB·소켓 재접속 검증이 사라진다.

## 결과
- 얻는 것: 0원 상시 공개와 K8s 역량 증명을 둘 다 챙긴다.
- 치르는 것: Compose와 매니페스트 두 벌을 맞춰 가야 한다. 라이브에서 K8s가 실제로 돈 것은 아니라고 정직하게 밝혀야 한다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 두 벌이 어긋나 k3d에서 되는 것이 라이브에서 안 됨 | 같은 이미지를 쓰고, 환경 변수 계약을 한 문서(design/01 §8)로 관리한다. AC-014로 양쪽을 시험한다 |
| (선택적 후속) Oracle ARM과 x86 이미지 차이 | Oracle을 추진하지 않아 지금은 해당 없다. 이미지도 amd64 하나만 빌드한다(DV-069). 추진하게 되면 멀티 아키텍처 빌드를 연다(TD-17 17-7) |

## 검증 방법
AC-014(두 호스팅에서 핵심 시나리오 통과)와 k3d에서 probe·PDB·롤링 중 재접속 시험. 라이브 쪽은 2026-12-19에 런북 L4-1~L4-12로 컨테이너 상태, 로그인, 보안 헤더, 자원 상한, 재부팅 후 복귀까지 확인했다(런북 8-5절). k3d 쪽은 S8-5에서 한다.

## 실서비스라면
관리형 K8s나 단일 노드 k3s를 쓰고 Compose는 로컬 개발용으로만 둔다.

## 재검토 조건
무료로 K8s를 상시 운영할 안정적인 경로가 생기거나 호스팅 제약이 풀릴 때.

## 관련 ADR
ADR-001, ADR-003(호스팅), ADR-014(배포·무중단), ADR-033(자원 예산), ADR-051(Funnel 실측), ADR-054(컨테이너 격리)

## 개정 이력
- 2026-11-05: `cloudflared`를 폐기하고 노출을 Tailscale Funnel로 바꿨다(도메인 미구입, ADR-003).
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 내용상 고친 것: ① compose 파일 구성을 실제 파일(`compose.yaml`·`compose.dev.yaml`·`compose.live.yaml`)로 바꿨다. ② `proxy` 행의 클라이언트 IP "미확인, G14에서 실측"을 ADR-051 결정 3과 운영 L4-6 결과로 고쳤다. 공식 nginx 이미지를 digest로 고정해 쓰는 것과 아직 없는 경로(`/ws`·`/grafana`, TD-17 17-11)도 적었다. ③ 운영 compose에 있는 `migrate` 행을 더했다. ④ `redis` 프로필은 아직 정의되지 않았다고 적었다. ⑤ 메모리 예산 절에 2026-12-19 기동 직후 측정(런북 8-5절)을 적었다. ⑥ 이미지가 amd64 하나라는 점(DV-069)을 위험 표에 적었다. 앞뒤 점검: `/grafana`가 사이트 `server` 블록이 아니라 8443 출처용 별도 블록이라는 2026-11-06 결정(F17 §8.4·§9.3)을 `proxy` 행에 적었다. `redis` 행의 근거를 대체된 ADR-006에서 ADR-031·038로 바꿨다. G8을 앞으로 실측할 일처럼 적은 문장을 로컬 통과(ADR-022)에 맞췄다.
