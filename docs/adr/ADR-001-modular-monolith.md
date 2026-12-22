# ADR-001: 모듈러 모놀리스 + 다중 엔트리포인트
- 상태: Accepted
- 날짜: 2026-11-03
- 구현: 2026-12-22 기준 일부 구현했다. 모노레포와 `modules/`(`identity`·`events`·`observability`), 경계 검사(`bun run arch`)는 S1~S2에서 만들었고, 엔트리포인트는 `api`와 `worker`가 같은 이미지 `pf-server`로 운영 중이다. `ws-gateway`는 아직 없고 S4에서 만든다.
- 근거: 원 계획안 모순 #5·#6, Phase 0 / 명세 Overview / 인터뷰 R9-Q2

## 맥락
유저가 0명인 포트폴리오에서 마이크로서비스를 쓰면 "Premature MSA를 피한다"는 서사와 맞지 않는다. 그렇다고 전부 한 프로세스에 넣기도 어렵다. HTTP API, WebSocket 연결 유지, 백그라운드 처리(이벤트 디스패처, 분석 워커)는 **부하 특성과 재시작 영향, 스케일 방식이 서로 다르다.** 특히 WebSocket 게이트웨이는 배포하면 연결이 끊긴다. api와 같은 프로세스에 두면 api를 배포할 때마다 접속이 끊긴다. 원 계획안은 "모놀리스인데 파드는 왜 나뉘는가"를 설명하지 못했고, 이 점이 모순으로 지적됐다.

## 결정
**모노레포 하나에 엔트리포인트를 여러 개 둔다.** 같은 코드, 같은 이미지에서 시작 명령만 바꿔 세 프로세스를 띄운다.

| 엔트리포인트 | 책임 | 스케일/재시작 특성 |
|---|---|---|
| `api` | HTTP API, 인증, 쓰기 트랜잭션(+ outbox 기록) | 무상태. 자유롭게 늘리고 재시작한다 |
| `ws-gateway` | WebSocket 연결 유지, 구독·브로드캐스트 | 연결을 쥐고 있다. 재시작하면 클라이언트가 다시 접속해야 한다(ADR-014) |
| `worker` | outbox 디스패처, 소비자, 정리 작업(이후 KataGo 분석) | 큐를 소비한다. 처리량에 맞춰 늘린다 |

## 설계 상세

### 저장소 구조
지금 저장소는 아래 모양이다. 정본은 [design/01](../design/01-repository-structure.md) §1이다.

```
apps/
  web/            Next.js
  api/            Elysia HTTP 엔트리포인트
  ws-gateway/     Bun.serve WebSocket 엔트리포인트(ADR-053, S4 예정)
  worker/         디스패처·소비자·정리 작업 엔트리포인트
modules/          모듈별 도메인 코드(아래 표). 공개 API는 index.ts 하나
packages/
  protocol/       REST·WebSocket·이벤트 스키마(ADR-004)
  db/             풀·트랜잭션·마이그레이션 실행기
  kernel/ config/ infra/ testkit/
```

처음에는 모듈 코드를 `packages/modules/` 아래에 두려 했지만, 구현에서는 최상위 `modules/`로 뺐다(design/01 §1). 모듈 사이의 계약은 `modules/<m>-contract` 패키지로 따로 둔다(ADR-052).

### 모듈(Bounded Context)
| 모듈 | M1 | 이후 |
|---|---|---|
| `identity` | 익명 세션, GitHub OAuth, 관리자 허용목록 | Passkey |
| `guestbook` | 글·반응·신고·숨김 | |
| `events` | outbox, 디스패처, 단계 추적, 흐름 집계 | |
| `realtime` | 구독·브로드캐스트 | 룸·대국 채널 |
| `observability` | 지표 노출 | |
| `game`, `ledger`, `deal`, `payment` | | Phase 1~5 |

2026-12-22 기준으로 있는 모듈은 `identity`, `events`(지금은 감사 로그 `events.audit_log`만), `observability`(구조화 로그와 `/healthz`·`/readyz`)다. `guestbook`은 S3, `realtime`은 S4에서 만든다.

### 경계 규칙
- 모듈은 **다른 모듈의 테이블을 직접 읽지 않는다.** 공개 함수(인터페이스)나 이벤트로만 주고받는다.
- 스키마는 모듈별로 나눈다. 쓰기는 `<m>`, 읽기는 `<m>_read`다(ADR-018). **스키마 사이에 FK를 두지 않는다.** FK가 있으면 모듈 간 마이그레이션 순서가 묶여 경계가 무너진다.
- 경계 위반은 CI에서 임포트 경계 검사로 실패시킨다. 수단은 셋이고 정본은 design/01 §5다.
  - 계층 규칙(`domain ↛ service` 등)과 패키지 방향은 **dependency-cruiser**(ADR-022)가 그래프 규칙으로 본다. 구문 분석은 swc로 한다.
  - CQRS 규칙(`usecase/query ↛ 쓰기 포트`)은 파일 이름이 아니라, 포트를 구현하는 어댑터가 건드리는 **스키마 객체**를 기준으로 `check-cqrs`가 본다.
  - 시간·난수·환경 변수·쓰기 위치 규칙은 `check-purity`가 AST로 본다.
  - 세 수단은 `bun run arch` 하나로 묶여 돌고, 위반이 하나라도 있으면 CI가 실패한다.

## 대안과 기각 이유
- **서비스별로 저장소와 DB를 나누는 MSA**: 배포, 마이그레이션, 계약 관리 비용이 크다. 이 규모에서는 증명할 이득이 없다.
- **완전 단일 프로세스**: WebSocket 연결 수명과 워커 부하가 api와 섞인다. 배포할 때 접속이 끊기는 문제를 따로 떼어 보여 줄 수 없다.

## 결과
- 얻는 것: 타입과 스키마를 공유하기 쉽다. 엔트리포인트마다 배포와 스케일을 따로 논의할 수 있다. 무료 호스팅의 자원 제약 안에서 컨테이너 수를 통제할 수 있다.
- 치르는 것: 모듈 경계는 규율로 지켜야 한다. 도구가 없으면 시간이 지나며 무너진다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 모듈 경계가 무너져 사실상 거대 모놀리스가 됨 | 임포트 경계 검사를 CI에 넣고 위반하면 실패시킨다(`bun run arch`, 지금 동작 중) |
| 세 엔트리포인트의 설정이 어긋남 | 설정은 `packages/config` 한 곳에서 읽는다. 다른 곳에서 `process.env`를 읽으면 `check-purity`가 잡는다(B9) |

## 검증 방법
- CI: 경계 검사 통과. 규칙마다 위반·통과·빈 픽스처를 두고 `scripts/arch.test.ts`가 확인한다.
- 세 엔트리포인트가 같은 이미지로 뜨고 각자 헬스체크에 응답한다. 지금은 `api`(`/readyz`)와 `worker`(`/healthz`)가 `pf-server` 이미지로 운영 compose에서 healthy인 것까지 확인했다([런북](../design/19-live-deploy-runbook.md) 8-5절). `ws-gateway`는 S4에서 더한다.

## 실서비스라면
유저 규모가 작으면 `api`와 `ws-gateway`도 한 프로세스로 합친다. 여기서 나눈 것은 "WebSocket 재배포 때 세션 복구"를 보여 주려고 일부러 고른 것이다.

## 재검토 조건
모듈 사이의 직접 참조가 계속 경계를 깨거나, 어떤 모듈을 다른 언어나 다른 팀으로 떼어 내야 할 때.

- 모듈 **안**의 구조(domain · service · usecase, CQRS)는 ADR-019·018이 정한다. 모듈 **사이**의 소통은 이벤트(outbox → inbox, ADR-005·020)가 기본이다.

## 관련 ADR
ADR-002(실행 환경), ADR-004(스택), ADR-014(무중단 배포), ADR-018(CQRS), ADR-019(계층), ADR-020(inbox), ADR-021(동시성), ADR-052(모듈 계약 패키지), ADR-053(ws-gateway 소켓 계층)

## 개정 이력
- 2026-11-16: 경계 규칙의 CQRS 검사는 정규식이 아니라 스키마 객체 기준 `check-cqrs`로 한다고 정정했다(design/01 §5, DV-004). 그때는 상태 줄에만 적었다.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 내용상 고친 것은 넷이다. ① 2026-11-16 정정을 경계 규칙 본문에 반영했다(DV-004). ② 저장소 구조를 실제 배치(최상위 `modules/`, design/01 §1)로 바꾸고 "(제안)"을 뗐다. ③ `ws-gateway`를 Elysia가 아니라 `Bun.serve`로 적었다(ADR-053). ④ 설정을 읽는 곳을 `packages/config`로 특정했다.
