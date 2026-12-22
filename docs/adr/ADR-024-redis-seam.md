# ADR-024: Redis는 M1에서 빼고 도입 이음새만 둔다
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 이음새는 S1-8에서 만들었다. 포트 4종이 `packages/kernel/src/ports`에, 메모리 어댑터 4종과 `PostgresEventTransport`가 `packages/infra/src`에 있다. Redis 어댑터와 compose의 `redis` 프로필 서비스는 아직 없다(Phase 3).
- 근거: 사용자 선택("M1 제외 + 도입 이음새 설계") / ADR-006(전달 계층, 당시 Proposed. 지금은 ADR-031로 대체) · ADR-010(재고 선점) · ADR-021(선점은 DB 안에서) / ADR-022(M1 스택)
- 관련 문서: [design/00](../design/00-system-overview.md) §4.2, [design/01](../design/01-repository-structure.md), [tech-stack.md](../domains/tech-stack.md)

## 맥락
M1은 Redis를 쓰지 않는다(ADR-022). 그런데 그 자리를 무엇이 대신하는지, 나중에 Redis를 붙일 때 무엇을 바꾸는지가 설계에 없었다. Phase 2(전달 계층 측정)와 Phase 3(타임딜 Lua 선점)이 Redis를 요구하므로, 지금 이음새를 정해 두지 않으면 그때 가서 코드 여기저기를 고쳐야 한다.

## 결정
1. M1에는 Redis 컨테이너를 두지 않는다. compose에는 `redis` 서비스를 프로필(`redis`)로 정의만 해 두고 기본 기동에서 뺀다(ADR-002).
2. Redis가 맡을 만한 기능은 포트(인터페이스) 뒤에 둔다. M1 구현은 메모리/Postgres 어댑터이고, Redis 어댑터는 포트 구현만 더하면 붙는다. usecase·service·domain은 바뀌지 않는다.
3. **정본은 Redis에 두지 않는다.** 선점·멱등·이력의 정본은 Postgres다(ADR-021). Redis는 휘발성 보조(카운터·캐시·전달 파이프)와 Phase 3의 재고 선점에만 쓴다.
4. 도입 여부는 측정으로 정한다(아래 도입 기준). Redis와 Valkey 중에서는 Redis로 확정했다(U8, 2026-11-05). 최신 버전의 라이선스 조건은 Phase 3을 시작할 때 공식 문서로 확인한다.

## 설계 상세

### 포트 (정의는 `packages/kernel/src/ports`, 구현은 `packages/infra/src`)
| 포트 | 책임 | M1 어댑터 | Redis 어댑터(후속) |
|---|---|---|---|
| `RateLimiter` | 키(세션·행위자)별 토큰 버킷/윈도우 판정 | 프로세스 메모리 | `INCR`+TTL 또는 스크립트 |
| `PresenceCounter` | 접속자 수 집계(근사) | gateway 메모리 | 집합/카운터 + TTL |
| `KeyValueCache` | 짧은 TTL 캐시(세션 검증 결과 등) | 프로세스 메모리 | `GET`/`SET EX` |
| `EventTransport` | outbox 이벤트를 구독 모듈로 전달 | Postgres 폴링 + `NOTIFY` | Redis Streams(소비자 그룹), ADR-031 |
| `StockReservation` (Phase 3) | 재고 원자 선점. 연산은 `reserve`·`release`·`confirm`·`restock`·`peek`(phases/00 §5.4). 영역 문서에서 `StockStore`라고 부르던 것과 같은 포트다 | 없음 | Lua 스크립트(ADR-010), 단일 Redis 인스턴스(P0 D6) |

- **`StockReservation`의 두 정리 경로는 순서가 정해져 있다.**
  1. 만료 스윕은 Postgres 예약 행 CAS(`active→expired`)가 성공한 뒤에만 `release.lua`를 부른다. Redis를 먼저 되돌리면 확정 중인 예약 수량이 두 번 복원된다.
  2. Redis 수량을 PG 정본에 맞추는 교정은 `rebuilding` 상태로 새 `reserve`를 막아 둔 동안에만 한다. 교정 중 동시 `reserve`는 카오스 시험 대상이다.
- `EventTransport`는 ADR-006이 말한 전달 인터페이스이고, 지금 정본은 그 결정을 대체한 ADR-031이다. 구독 쪽은 늘 `ReceiveMessage` → inbox 저장이라 전달 계층이 바뀌어도 소비자는 그대로다(ADR-020).
- 포트는 `kernel`에, 구현은 `packages/infra/src/{memory,postgres}`에 둔다. Redis 어댑터가 생기면 `redis` 폴더를 더한다.
- 의존 규칙은 경계 규칙 B10으로 검사한다. `@pf/infra`는 조립 코드(`apps/*/src/compose/`)에서만 임포트할 수 있어서 `domain`·`service`·`usecase`가 구현 패키지를 가져다 쓸 수 없다(`.dependency-cruiser.cjs`의 `B10-infra`).

### 지금 있는 어댑터 (2026-12-22)
| 포트 | `@pf/infra` 구현 | 같은 계약 스위트를 도는 것 |
|---|---|---|
| `RateLimiter` | `MemoryRateLimiter` | `MemoryRateLimiter`, testkit `FakeRateLimiter` |
| `PresenceCounter` | `MemoryPresenceCounter` | 메모리 구현, testkit 대역 |
| `KeyValueCache` | `MemoryKeyValueCache` | 메모리 구현, testkit 대역 |
| `EventTransport` | `MemoryEventTransport`, `PostgresEventTransport` | 메모리, Postgres, testkit 대역 |

계획(S1-8)은 네 포트 모두 메모리·Postgres 두 어댑터를 요구했지만, 세 포트의 Postgres 설계(표·질의)가 어디에도 없었다. 그래서 '두 어댑터'를 운영 메모리 구현과 시험 대역으로 읽었고, Postgres 쪽 세 포트 어댑터는 만들지 않았다(DV-021). 설계가 생기면 같은 스위트에 팩토리를 더한다. `PostgresEventTransport`는 디스패처 트랜잭션 안에서 구독자의 `receive`를 부르고 같은 트랜잭션에서 `NOTIFY`를 보낸다. outbox·inbox 표와 디스패처는 S3에서 만든다.

### M1 기능별 처리 (Redis 없이)
| 기능 | M1 처리 | 알려진 한계 | Redis가 풀어 주는 것 |
|---|---|---|---|
| 세션 속도 제한 | api 프로세스의 메모리 버킷. IP 기준은 nginx `limit_req`. 익명 세션 발급 자체에도 전역 토큰 버킷을 두기로 했다(ADR-003: IP를 확인하지 못할 때 세션 기준 제한을 우회하는 것을 막는다). IP를 얻을 수 있게 된 지금은 과부하 대응(design/18 C5)으로 남아 있고 아직 구현하지 않았다(ADR-051 결정 3) | api를 여러 개 띄우면 한도가 인스턴스마다 따로 잡힌다. 전역 버킷도 인스턴스별이라 레플리카가 2개 이상이면 Redis로 공유해야 한다 | 인스턴스 간 공유 한도 |
| 접속자 수 | gateway 메모리 합 | gateway 인스턴스끼리 합산할 수 없다 | 합산 |
| 세션 검증 캐시 | gateway 메모리 30초 | 인스턴스 간 무효화가 안 된다(최대 30초 지연, design/06) | 즉시 무효화 |
| 멱등 키 | Postgres `request_key`(트랜잭션 안) | 쓰기마다 DB 왕복이 하나 는다 | 옮기지 않는다. 정합성 면에서 DB가 낫다 |
| 이벤트 전달 | Postgres 폴링 + `NOTIFY` | 처리량·지연에 상한이 있다 | 낮은 지연, 팬아웃 |

- M1은 단일 인스턴스(Compose)라 위 한계가 드러나지 않는다. k3d 검증에서 레플리카를 늘릴 때(ADR-002) 한계를 재서 기록하고 도입 기준에 반영한다.
- 2026-12-22 기준으로 api에는 `RateLimiter` 포트를 쓰는 `RateLimitGuard`가 있지만, 아직 어느 라우트 체인에도 붙이지 않았다(`apps/api/src/compose/identity-routes.ts`). 규칙과 수치는 S6-4에서 정한다. ws-gateway는 아직 없어서(S4) gateway 쪽 항목은 설계 상태다.

### 도입 기준 (하나라도 맞으면 Redis 어댑터를 켠다)
| 조건 | 측정 방법 |
|---|---|
| 폴링 주기를 조정해도 outbox→소비 지연 p95가 목표(예: 1초)를 못 맞춤 | 지표 `pf_event_end_to_end_seconds`·`pf_outbox_oldest_age_seconds`(design/features/17) |
| 폴링 부하 때문에 Postgres 쓰기 p95가 나빠짐 | 부하 시험(k6) 전후 비교 |
| 다중 레플리카에서 공유 속도 제한·presence가 필요함 | k3d 레플리카 시험 |
| Phase 3 재고 선점 착수 | ADR-010. 이 경우 Redis는 필수다 |

도입할 때 할 일은 네 가지다.
1. Redis 어댑터 구현(포트 공용 계약 스위트 통과)
2. compose 프로필 활성화, 메모리 상한과 `maxmemory-policy` 설정
3. 라이선스 조건 확인(제품 선택은 U8로 Redis 확정)
4. 장애 모드 시험

### 장애 시 거동 (도입 후 기준)
| 포트 | Redis 장애 시 | 이유 |
|---|---|---|
| `RateLimiter` | fail-open + 지표 경보(nginx IP 제한은 남는다) | 가용성 우선. 방어선이 하나 더 있다 |
| `PresenceCounter` | 마지막 값 유지 또는 숨김 | 표시용 근사값이다 |
| `KeyValueCache` | 캐시를 건너뛰고 DB를 직접 본다 | 정본이 아니다 |
| `EventTransport` | outbox에 쌓아 두고 기다렸다가 Redis가 돌아오면 재개한다. Postgres 폴링으로 되돌릴 수 있게 둔다 | 정합성 우선(유실 없음) |
| `StockReservation` | 선점 거부(초과 판매 0 우선) | ADR-010 |

> 몰림 중에 `KeyValueCache`를 건너뛴 요청이 원본 장애로 번지지 않게 하는 보강(L1 병합, 원본 동시 실행 상한 유지)과, `noeviction` 단일 인스턴스에 캐시 키를 두지 않는 이유는 [design/18 §3.3·§9](../design/18-hot-cache-and-surge-control.md)에 있다(ADR-049, Accepted 2026-11-06. Phase 3 Redis에 캐시 키를 두지 않는 것은 HC-9로 확정).

### 시험
- 포트마다 계약 시험 스위트가 하나 있고, 모든 어댑터(메모리·Postgres·Redis)와 testkit 대역이 같은 스위트를 통과해야 한다([design/08](../design/08-test-strategy.md)). 스위트는 `packages/infra/test/contract/*.contract.ts`에 있다.
- Redis 어댑터를 더하는 시점에 Redis 컨테이너를 L3 시험 환경에 넣는다.

## 대안과 기각 이유
- **M1에 Redis 도입(속도 제한·presence·캐시)**: 규모에 비해 과하고 컨테이너와 장애 모드가 는다. 이음새만 두면 도입 시점에 같은 효과를 낼 수 있다.
- **M1에서 전달 계층까지 Redis Streams**: ADR-006이 요구한 측정을 하기도 전에 결정해 버리는 셈이다. 범위가 커지고 내구성 설정(AOF) 위험을 M1에 끌어들인다.
- **Redis를 정본으로 사용(멱등·선점)**: 상태가 DB와 갈라져 정합성 문제가 생긴다(ADR-021에서 기각).
- **이음새 없이 직접 호출**: 도입할 때 usecase 전반을 고쳐야 한다.

## 결과
- 얻는 것: M1 풋프린트를 작게 유지하고, 도입할 때는 어댑터만 더하며, 도입 근거가 측정으로 남는다.
- 치르는 것: 포트·어댑터 패키지(`packages/infra`)와 계약 시험 스위트를 만들어야 한다(S1-8에서 만들었다). 메모리 어댑터는 다중 인스턴스에서 한계가 있다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 포트가 Redis에 맞춰 과설계됨 | 포트에는 지금 필요한 연산만 둔다. 운영 구현과 시험 대역(`EventTransport`는 Postgres까지)이 같은 계약 스위트를 돌며 실제로 쓰인다 |
| 메모리 어댑터의 한계를 잊음 | 위 표로 문서에 남기고, k3d 레플리카 시험으로 한계를 수치로 잰다 |
| 도입이 계속 미뤄짐 | 도입 기준 표를 타임딜(Phase 3) 착수 때 검토 항목으로 둔다(ADR-006·ADR-031) |

## 검증 방법
- 경계 검사: 조립 코드가 아닌 곳에서 `packages/infra`를 임포트하면 `bun run arch`의 B10이 CI를 실패시킨다.
- 포트 계약 스위트가 메모리 어댑터와 testkit 대역에서 통과한다. `EventTransport`는 `PostgresEventTransport`도 통합 시험(`packages/infra/test/integration`)에서 같은 스위트를 돈다.

## 실서비스라면
매니지드 Redis(복제·페일오버)를 두고 캐시, 속도 제한, 전달을 용도별로 나눈다.

## 재검토 조건
도입 기준을 만족할 때. 타임딜(Phase 3) 시점의 판정(ADR-031. ADR-006은 031로 대체됐다). Valkey로는 바꾸지 않는다(U8: Redis 확정).

## 관련 ADR
ADR-002, ADR-006, ADR-010, ADR-020, ADR-021, ADR-022

## 개정 이력
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 포트·구현 경로를 실제 경로(`packages/kernel/src/ports`, `packages/infra/src/{memory,postgres}`)로 고쳤다. '지금 있는 어댑터' 절을 더해, 세 포트는 Postgres 어댑터 없이 메모리 구현과 testkit 대역이 계약 스위트를 돈다는 점을 적었다(DV-021). 의존 규칙을 실제 검사인 B10(`@pf/infra`는 조립 코드에서만)으로 적고, 위험·검증 방법의 '메모리·Postgres 두 어댑터' 서술을 같은 근거로 고쳤다. 근거: DV-021, `.dependency-cruiser.cjs`, `packages/infra/test/contract/`. 앞뒤 점검: 근거 줄과 포트 표, `EventTransport` 설명에서 대체된 ADR-006을 정본처럼 인용하던 곳을 ADR-031로 바꿨다. 익명 세션 발급 전역 버킷은 ADR-003·051에 맞춰 "과부하 대응으로 남아 있고 미구현"이라고 고쳤다. `RateLimitGuard`가 아직 라우트에 붙지 않았다는 사실을 ADR-008과 맞췄다.
