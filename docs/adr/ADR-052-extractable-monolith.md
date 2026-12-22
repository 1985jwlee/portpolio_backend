# ADR-052: 추출 가능한 모놀리스(계약 패키지, 버전 정책, 추출 게이트)
- 상태: Accepted
- 날짜: 2026-11-11
- 구현: 2026-12-22 기준 대부분 S1-18(2026-11-27)에서 구현했다. 계약 패키지 `@pf/events-contract`, B13·B14 임포트 규칙, `check:contract-version`·`check:isolated`·`check:migration-isolation`, 모듈별 `migrations/` 폴더와 `pf_migrations.<모듈>` 이력 표가 CI에서 돈다. 남은 것은 `ActorContext` 주입(결정 4), guestbook 분리 스파이크(결정 5), 모듈별 `drizzle.config.ts`와 `db:generate`(결정 7, TD-12 12-3)다.
- 근거: 사용자 요청(2026-11-11) "언제든 MSA로 전환이 가능한 모놀리스가 가장 중요하다. 공용 모듈은 별개 폴더로 관리하고 버저닝도 필요하다." · ADR-001(모듈러 모놀리스) · ADR-030(서비스 분리 기준) · ADR-043(사가·보상) · ADR-050(증거 규칙)
- 관련 문서: [design/01](../design/01-repository-structure.md) §1·B4·B7 · [design/05](../design/05-event-catalog.md) · [phases/00](../design/phases/00-platform-evolution.md) §2.4(B12)

## 맥락
ADR-001·030은 MSA를 쓰지 않는다고 정했다. 그런데 사용자의 모토는 "MSA로 쓰는 게 아니라, 필요할 때 떼어 낼 수 있게 만든다"이고, 이 프로젝트에서 가장 중요하게 여기는 품질이 이것이다. 결정 당시(2026-11-11) 설계는 이 모토를 일부만 담고 있었다. 아래 표는 그때의 상태다.

| 이미 있던 것 | 비어 있거나 위험했던 것 |
|---|---|
| `packages/`의 공용 분리(kernel·protocol·db·infra·config·testkit), B7(packages ↛ modules/apps), B4(모듈 밖에서는 `@pf/<m>`의 `index`만) | 버전이 없었다. 모든 패키지가 늘 최신끼리 묶여 있어서, 떼어 낼 때 '어느 버전의 계약을 쓰는가'가 정해져 있지 않았다 |
| 이벤트 봉투의 `schemaVersion`(design/05) | `@pf/protocol` 하나에 모든 모듈의 REST·WS·이벤트 스키마를 둘 계획이라, 모듈 하나를 떼면 전체를 끌고 가야 했다 |
| 모듈 간 FK 금지, 다른 모듈 표 직접 읽기 금지 | `packages/db`가 모든 모듈의 `./schema`를 모아 마이그레이션을 집계했다(모듈이 마이그레이션을 소유하지 않았다) |
| dependency-cruiser 경계 검사 | 모듈이 혼자 빌드·실행되는지는 검사하지 않았다. 모토를 증명할 수단이 없었다 |
| | `realtime`·`worker`가 `identity` 공개 usecase(`ResolveSession` 등)를 직접 호출하게 그려져 있었다(architecture §2) |
| | 일부 모듈 쌍이 같은 트랜잭션에서 `InTx`를 부른다(B12 허용 쌍). 떼어 내면 깨지는 결합이다 |

## 결정
1. 계약은 모듈의 공개 표면이고 별도 패키지다. 모듈마다 `@pf/<m>-contract`(이벤트 스키마, DTO, 공개 usecase 포트, 오류 코드)를 둔다. **다른 모듈과 엔트리포인트는 상대 모듈의 구현이 아니라 계약만 의존한다.** B4를 'index만'에서 '계약만'으로 강화한 것이다.
2. `@pf/protocol`에는 공용 봉투, 상수, 전송 규약만 남기고, 모듈별 이벤트와 DTO는 각 계약 패키지로 옮긴다.
3. 버전은 경계에만 붙인다. 대상은 ⓐ 모듈 계약 패키지 ⓑ `kernel`(아무것도 임포트하지 않는 가장 안정된 층)이다. 구현 내부, `infra`, `testkit`에는 붙이지 않는다(비용에 비해 얻는 게 없다). S1-18에서 공용 봉투를 담은 `packages/protocol`도 버전 게이트 대상에 넣었다(DV-032).
   - 계약 변경은 하위 호환이면 minor, 호환을 깨면 major다. 이벤트는 `schemaVersion`을 올리고, 구버전 소비자를 위한 업캐스트나 병행 발행 기간을 둔다.
   - CI: 골든 JSON(`packages/protocol/golden` 방식을 계약 패키지로 넓힌다)이 바뀌었는데 버전이 오르지 않았으면 실패한다.
4. 인증 경계는 `ActorContext` 값으로 푼다. 모듈은 `identity`를 호출하지 않는다. 엔트리포인트(api·ws-gateway·worker)가 세션 쿠키를 `ActorContext`(행위자, 역할)로 풀어서 넣어 준다.
   - 모듈을 서비스로 뗄 때는 엣지가 `ActorContext`를 수명이 짧은(분 단위) 서명 토큰으로 직렬화하고 받는 쪽이 되살리는 어댑터만 더한다.
   - 브라우저 쪽은 계속 불투명 세션 쿠키다(06-auth: 즉시 폐기, 세션 고정 방지, DB가 유출돼도 무효). JWT는 내부 구간의 직렬화 형식일 뿐이고, 실제로 분리할 때 들인다.
5. 추출 가능성을 게이트로 만든다. 모듈마다 ⓐ 선언한 의존(계약, kernel)만으로 타입체크·빌드되는지 ⓑ 단독 엔트리로 번들되는지를 CI에서 확인한다. 증거로 한 모듈(후보: guestbook)을 별도 프로세스로 띄우는 스파이크를 남긴다(ADR-050).
6. 한계를 문서에 적는다. `InTx` 쌍(예: order→deal `ConfirmStockInTx`, order→ledger `PostJournalsInTx`, support→chat)은 사가(ADR-043)로 바꾸기 전까지 '언제든 떼어 낼 수 있다'가 성립하지 않는다. 그래서 추출 가능성은 모듈 쌍 단위로 표기한다(가능 / 사가 전환 필요 / 불가).

## 사용자 결정 (2026-11-11 확정)
| # | 결정 | 선택 | 표기 |
|---|---|---|---|
| 1 | 모토의 엄격도 | 공개 계약을 통한 의존만 허용. `InTx` 쌍은 유지하되 추출 가능 여부를 쌍 단위로 표기 | [권장수용] |
| 2 | 모듈별 마이그레이션 소유 | 지금 확정. `packages/db`의 마이그레이션 집계를 없애고 모듈이 자기 마이그레이션을 소유한다(아래 결정 7) | **[사용자 변경]** (권장은 '방향만 정하고 구현 단계 0에서 결정') |
| 3 | 버전 도구 | 수작업 + CI 검사(`package.json` 버전을 직접 올리고, 골든 JSON이 바뀌었는데 버전이 그대로면 CI 실패) | [권장수용] |

**개별 승인 (2026-11-11, 모두 [권장수용])**
| 제안 | 내용 | 승인 |
|---|---|---|
| 1·2 | 모듈별 `@pf/<m>-contract`, 계약만 임포트, `@pf/protocol`에서 모듈별 이벤트·DTO 분리 | 승인 |
| 3 | 경계에서만 버전, 이벤트 `schemaVersion`과 업캐스트/병행 발행 | 승인 |
| 4 | `ActorContext` 주입, 분리할 때만 서명 토큰으로 직렬화, 브라우저는 세션 쿠키 유지 | 승인 |
| 5·6 | 추출 CI 게이트 + guestbook 분리 스파이크, `InTx` 쌍 단위 표기 | 승인 |

7. 모듈이 자기 마이그레이션을 소유한다(결정 2).
   - 폴더와 설정: `modules/<m>/migrations/`와 `modules/<m>/drizzle.config.ts`(`schema`는 그 모듈의 `adapter/postgres/schema.ts`, `out`은 위 폴더). `db:generate`는 모듈 지정 인자를 받는다.
   - 이력 표는 모듈마다 따로 둔다(`migrationsSchema = "pf_migrations"`, `migrationsTable = <모듈>`). 이력 표를 모듈 스키마(`<m>`)에 두지 않는 이유가 있다. `drizzle-kit generate`가 만든 0000이 `CREATE SCHEMA "<m>"`으로 시작하므로 마이그레이터가 먼저 만든 스키마와 부딪칠 수 있다(소스와 생성물로 확인했고, 동작은 G10b가 확인했다). 그전 G10 스파이크는 `drizzle.__drizzle_migrations` 하나를 썼다.
   - 규칙: 마이그레이션은 다른 모듈의 스키마 객체(표, 함수, 트리거)를 참조하지 않는다. 스키마 간 FK 금지(ADR-001)를 넓힌 것이다. 이 규칙이 있어야 모듈을 어떤 순서로 적용해도 결과가 같다.
   - `packages/db`에는 풀, 트랜잭션, 실행기(모듈 폴더 목록을 받아 차례로 적용)만 둔다. 모듈 목록은 엔트리포인트와 `scripts`가 조립한다. 모듈을 떼어 낸 서비스는 자기 폴더만 넘겨 같은 실행기를 쓴다.
   - G10b로 개발 PC에서 확인했다(2026-11-11, 커밋 `dc4bbe8`, PASS). 모듈별 이력 표 적용, 6가지 순서에서 결과 불변, 부분 재적용 격리, 단독 적용, 멱등이 3회 모두 통과했다. 공유 기본 이력 표는 역순으로 적용하자 오류 없이 두 모듈을 건너뛰었다(관찰). 그래서 모듈별 이력 표는 꼭 있어야 한다. 증거: [`spikes/g10b-module-migrations`](../../spikes/g10b-module-migrations/ENV.md). 한계: 합성 스키마, 개발 PC 한 곳.

## 구현 현황 (2026-12-22)
| 결정 | 구현 | 남은 것 |
|---|---|---|
| 1 계약만 의존 | `.dependency-cruiser.cjs`의 B13 세 규칙. `B13-impl-module`(모듈은 다른 모듈의 구현이 아니라 `-contract`만), `B13-impl-app`(엔트리포인트의 조립 밖 코드는 모듈 구현을 임포트하지 않음), `B13-contract`(계약 패키지는 `@pf/kernel` 말고 아무것도 임포트하지 않음, `import type`도 센다). 계약 패키지는 `modules/events-contract`(`ContractErrorDto`와 골든) 하나다 | 다른 모듈의 계약 패키지는 그 모듈의 첫 공개 표면이 생길 때 만든다 |
| 2 protocol 분리 | `@pf/protocol`에 아직 모듈별 이벤트·DTO가 없어서 옮길 것이 없었다. 규칙으로만 실현했다. design/01 §5 B13 칸에 "모듈 고유 이벤트·DTO는 `@pf/<m>-contract`, `@pf/protocol`에는 공용 봉투·상수만"을 적었다(DV-032) | 첫 모듈 이벤트·DTO를 만드는 S3-3이 계약 패키지에 둔다 |
| 3 경계 버전 | `scripts/check-contract-version.ts`(CI `contract` 잡). 대상은 `modules/*-contract`, `packages/kernel`, `packages/protocol`이다. protocol도 게이트에 걸리게 `version`과 `contract.lock.json`을 더했다(DV-032). 기준선은 패키지별 `contract.lock.json`(`{ version, hash }`)이고, 해시는 `src/**/*.ts`와 `golden/**/*.json`을 덮는다. 2026-12-22 버전은 kernel 2.1.0, protocol 0.1.2, events-contract 0.1.0이다 | 해시가 소스 바이트라 주석·서식만 바뀌어도 버전을 올려야 한다. minor/major 구분은 판정하지 않고 오르기만 하면 통과한다 |
| 4 `ActorContext` | B14(`B14-identity`)가 identity가 아닌 모듈이 identity·identity-contract를 임포트하지 못하게 막는다. design/01 §2 다이어그램의 `GB → ID`·`RT → ID`는 B14에 맞춰 지웠다(DV-039) | `ActorContext` 타입이 아직 없다. kernel `UseCase`의 `Ctx`를 열어 둔 것도 그 때문이다(`packages/kernel/src/ports/use-case.ts`) |
| 5 추출 게이트 | `scripts/check-isolated.ts`(CI `contract` 잡). 모듈마다 임시 디렉토리에 그 모듈과 선언한 `@pf/*` 의존만 복사해 격리 타입체크와 번들을 돌린다. 타입체크가 필수다(G11 기준 4) | guestbook 분리 스파이크는 guestbook 모듈이 생긴 뒤(S3) |
| 6 쌍 단위 표기 | 이런 `InTx` 쌍은 Phase 1~6에만 있다 | 그 Phase 설계·구현 때 |
| 7 모듈별 마이그레이션 | `modules/identity/migrations`, `modules/events/migrations`. 실행기(`packages/db/src/migrations.ts`)가 `pf_migrations.<모듈>` 이력 표를 쓰고, `scripts/db-migrate.ts`가 저널이 있는 모듈 폴더를 모은다. 다른 모듈 스키마 참조는 `scripts/check-migration-isolation.ts`(B14 SQL 절, CI `migration-immutable` 잡)가 막는다(DV-005). `migration immutable` 대상 경로도 모듈 폴더로 맞췄다(DV-017) | 모듈별 `drizzle.config.ts`와 `db:generate`가 없어 지금은 마이그레이션을 손으로 쓴다(TD-12 12-3) |

## 대안과 기각 이유
- **모든 패키지에 semver**: 내부를 고칠 때마다 버전 부담이 생기는데, 소비자가 같은 저장소 안에 있어서 얻는 게 없다. 경계에만 붙인다.
- **지금 MSA로 시작**: ADR-001·030의 기각 사유(자원과 계약 비용)가 그대로다. 이 ADR은 그 결정을 뒤집지 않는다.
- **세션 대신 JWT로 통일**: 즉시 폐기가 안 되고, 키 하나가 전체 위조 권한이 되고, 브라우저 저장 위험이 있다. 분리 시점의 내부 구간에만 쓴다.

## 결과 (얻는 것 / 치르는 것)
- 얻는 것: 떼어 낼 때의 비용이 구조에 미리 반영되고, 모토를 CI로 검증한다.
- 치르는 것: 구현 초기에 계약 패키지와 버전 검사 작업이 늘고, 모듈 수(M1 5개, 이후 10개 이상)만큼 패키지가 는다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 계약 패키지는 형식만 남고 구현 모듈로 임포트가 샘 | dependency-cruiser 규칙으로 '계약만'을 강제한다(B13, S1-5·S1-18에서 작성) |
| 작업 비용 때문에 버전 규율이 무너짐 | 변경 감지를 `contract.lock.json` 해시 비교로 자동화했다(`check:contract-version`) |
| `InTx` 쌍을 숨기고 '떼어 낼 수 있다'고 주장 | 결정 6의 쌍 단위 표기를 문서에 강제한다 |

## 검증 방법
- 추출 게이트(결정 5)가 CI에서 통과하고, guestbook 분리 스파이크의 원시 결과·환경·커밋 해시가 남아야 한다. 2026-12-22 기준 앞의 것은 CI `contract` 잡으로 돌고, 스파이크는 아직 없다.
- G11(합성 모듈 스파이크, 2026-11-11, [`spikes/g11-module-extraction`](../../spikes/g11-module-extraction/ENV.md))
  - 임포트 규칙 위반 5종 검출, 선언한 의존만으로 격리 빌드, 버전 게이트, 인프로세스와 별도 프로세스의 결과 동일, 토큰 6종이 3회 모두 통과했다.
  - 사전 고정 기준 4(계약 없는 realtime 빌드 실패)는 3회 모두 FAIL이었다. 계약을 `import type`으로만 써서 번들이 누락을 보지 못한다. 그래서 **결정 5의 추출 게이트에는 격리 타입체크가 꼭 있어야 한다**(번들만으로는 모자라다, 보완 기준 4c 통과). 이 결론을 `design/01` B13과 `design/11` S1-18에 반영했고, `check-isolated.ts`가 그대로 구현했다.
  - 한계: 합성 모듈, HTTP 대체 전송, 개발 PC 한 곳. 실제 guestbook과 `InTx` 쌍은 검증하지 않았다.
  - 호스트 재측정(2026-11-11, 집 서버, [`ENV.md`](../../spikes/g11-module-extraction/ENV.md))에서도 사전 고정 기준 4가 3회 모두 같게 FAIL이었고, 4b·4c는 PASS였다. 격리 `tsc` 타입체크가 필요하다는 결론은 환경이 바뀌어도 같다.
- G10b: 모듈별 마이그레이션 시험(결정 7). 기준은 시험 전에 `spikes/g10b-module-migrations/README.md`에 적고 커밋했다(커밋 `dc4bbe8`, ADR-050). 요지는 다음과 같다.
  - ⓐ 모듈 둘이 각자 폴더와 이력 표로 새 DB에 적용된다
  - ⓑ 적용 순서를 바꿔도 스키마 덤프가 같다
  - ⓒ 한 모듈을 다시 적용하면 그 모듈 이력만 바뀌고 다른 모듈은 그대로다
  - ⓓ 한 모듈 폴더만 있는 빈 DB에서 단독으로 적용된다
  - ⓔ 3회 반복해도 같다

  실패하면 결정 7을 거두고 '집계 유지'로 돌아간다(그때 결정 2는 사용자가 다시 정한다). 개발 PC와 호스트 재측정(2026-11-11) 모두 PASS였다.
- 성공 기준: 고른 모듈 하나가 계약 패키지와 kernel만으로 혼자 빌드·기동하고 기존 통합 시험을 통과한다.
- 재검토 조건: 계약 패키지 관리 비용 때문에 모듈 하나를 더하는 시간이 눈에 띄게 늘면(구현 단계 1에서 사람이 잰다) 결정 1·3을 다시 본다.

## 실서비스라면
서비스 간 호출 계약(gRPC를 쓸지는 미정)과 서비스 인증(mTLS 같은 서비스 자격증명)을 함께 정한다. 그때 결정 4의 서명 토큰 형식과 키 회전을 확정한다.

## 재검토 조건
- ADR-030의 5축 가운데 둘 이상이 강하게 해당하는 모듈이 생겼을 때(실제 분리 착수)
- 사용자 결정 1이 '직접 의존 0'으로 바뀔 때

## 관련 ADR
ADR-001 · ADR-030 · ADR-043 · ADR-022 · ADR-050

## 개정 이력
- 2026-11-11: 사용자 결정 1~3과 제안 1~6을 모두 확정해 Accepted가 됐다. 결정 7(모듈별 마이그레이션)은 G10b로 가능성을 확인했다(개발 PC, 합성 스키마). G11에서 기준 4 FAIL을 보고 추출 게이트에 격리 타입체크를 필수로 넣었다.
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. '결정 (제안)' 제목을 '결정'으로 바꾸고, 맥락 표가 결정 당시 상태라는 것을 밝혔다. '구현 현황' 절을 더해 S1-18 결과와 남은 일을 결정별로 적었다. 결정 3의 버전 게이트 대상에 `packages/protocol`이 들어간 것(DV-032), 결정 2가 규칙으로만 실현된 것(DV-032), `db:generate` 미배선(TD-12 12-3)을 반영했다. 위험 표의 'B13 규칙 작성은 구현 단계 0'을 작성 완료로 고쳤다. G10b 기준을 고정한 위치를 실제 경로(`spikes/g10b-module-migrations/README.md`)로 고쳤다(이전 표기는 `spikes/g4-g10-db/`). 근거: `.dependency-cruiser.cjs`, `scripts/check-*.ts`, `.github/workflows/ci.yml`, DV-005·DV-017·DV-032·DV-039, TD-12 12-3, `packages/kernel/src/ports/use-case.ts`. 결정 6의 order→ledger 함수 이름을 phases/00 §2.4 쌍 #3 정본에 맞춰 `PostJournalsInTx`로 고쳤다.
