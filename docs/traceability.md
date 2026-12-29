# 설계 → 구현 → 검증 추적표

이 저장소는 **모든 것을 먼저 설계한 뒤 AI 를 이용해 구현한다**는 방식을 증명한다. 이 표는 그 사슬이 끊기지 않았음을 보여 준다: 명세의 인수 기준(AC) → 구현 작업(S단계, [구현 계획](design/11-implementation-plan.md)) → 시험 → 코드 위치.

- **갱신 시점:** 구현 작업 한 건이 끝날 때마다 해당 AC 행의 `시험`·`코드`·`상태`를 채운다(작업 진행 절차 §6). 사람이 직접 고치되, 자동 검사(S1-16)가 어긋남을 잡는다.
- **상태:** `미구현` → `구현`(코드 있음) → `검증`(시험이 통과하고 AC 의 Given/When/Then 을 실제로 재현). 시험 없이 `검증`으로 올리지 않는다.
- **시험 칸:** 시험 파일 경로와 시험 이름(`bun test --reporter=junit --reporter-outfile=<파일>` 의 `testcase` `classname`·`name` — 기본 출력에는 통과한 시험 이름이 없다)을 적는다. 증거 규칙은 [ADR-050](adr/ADR-050-evidence-rule.md).
- **구현 작업 칸**은 구현 계획에서 AC 를 완료 기준으로 언급한 작업을 기계적으로 뽑은 초기값이다(없으면 `—`; 작업이 추가되면 갱신).
- 설계를 고치게 만든 구현 중 발견은 [설계 대비 구현 편차 로그](deviation-log.md)에 남긴다.

| AC | 제목 | 구현 작업 | 시험 | 코드 | 상태 |
|---|---|---|---|---|---|
| AC-001 | 익명 글 작성이 이벤트로 이어진다 | S3, S9-1, S9-4 | `apps/api/test/integration/entry-flow.test.ts` — `글을 쓰면 worker 가 목록에 올리고, 그 추적의 단계가 순서대로 남는다` | `apps/api/src/compose/guestbook-routes.ts`, `apps/worker/src/compose/pipeline.ts` | 구현(일부) — 서버 흐름까지. 화면 단계(E2E)가 없어 `검증` 이 아니다 |
| AC-002 | 원자성 | S3-2 | `apps/api/test/integration/entries.test.ts` — `에서 끊기면 500 이고 아무 행도 남지 않으며 같은 키로 다시 201 이다(G2)` | `modules/guestbook/src/usecase/command/post-entry.ts`, `modules/events/src/adapter/postgres/outbox-writer.ts` | 구현 |
| AC-003 | 멱등 소비 | S3-4 | `modules/events/test/integration/inbox.test.ts` — `같은 봉투를 두 번 받아도 행·received·효과가 하나다` | `modules/events/src/usecase/event/receive-message.ts`, `run-inbox.ts` | 구현 |
| AC-004 | 익명 글은 수정할 수 없다 | S6-2 | — | — | 미구현 |
| AC-005 | 로그인 글 수정·삭제 | S6-2 | — | — | 미구현 |
| AC-006 | 숨김 | S6-3 | — | — | 미구현 |
| AC-007 | 속도 제한 | S6-12, S6-4 | `apps/api/test/guards.test.ts` — `R1 규칙이 없으면 limiter 를 부르지 않고 통과한다`<br>`packages/infra/test/rate-limiter.test.ts` — `M1 둘째 창 규칙만 틀려도 ValidationError 로 거부한다`<br>`apps/api/test/identity-routes.test.ts` — `같은 사용자의 4번째 요청은 429 이고 대기 시간과 한도를 헤더로 알린다`<br>`apps/api/test/integration/auth.test.ts` — `B5 조립된 api 는 같은 사용자의 4번째 프로필 요청을 429 로 거절한다`<br>`apps/api/test/guestbook-routes.test.ts` — `세션 하나는 6번째가 429 이고 12초 뒤 1건, 시간 창은 30건 용량이다(G12)` | `apps/api/src/compose/guards.ts` `RateLimitGuard`, `apps/api/src/compose/identity-routes.ts` `write.profile`, `packages/infra/src/memory/memory-rate-limiter.ts` | 구현(일부) — 429 + `Retry-After`·`RateLimit-*` 와 다중 창 메커니즘, `PUT /api/me/profile` 배선까지 S2-5 에서, `POST /api/entries` 의 세션·사이트 전체 제한은 S3 에서 구현·시험. 운영 수치 확정과 다른 라우트는 S6-4 몫이라 `검증` 이 아니다 |
| AC-008 | 실시간 반영과 복구 | S4-3, S4-8, S5-4 | — | — | 미구현 |
| AC-009 | 프라이버시 | S4-5, S6-11 | — | — | 미구현 |
| AC-010 | 정적 폴백 | S8-2 | — | — | 미구현 |
| AC-011 | 보관 | S6-6 | — | — | 미구현 |
| AC-012 | 지표·임베드 | S7-3 | — | — | 미구현 |
| AC-013 | 성능 | S6-11, S6-12, S9-2, S9-6 | — | — | 미구현 |
| AC-014 | 집 PC 단일 호스트 배포 | S8-1, S8-5, S9-4 | — | — | 미구현 |
| AC-015 | 동시 선점 | S3-3 | `modules/events/test/integration/claim.test.ts` — `동시 8개가 한 건을 선점하면 한 곳만 받는다`<br>`modules/events/test/integration/lease.test.ts` — `outbox·inbox: 다른 실행이 다시 선점한 행에 옛 토큰은 complete·fail·release 모두 0행이다` | `modules/events/src/adapter/postgres/raw/outbox-claim.ts`, `raw/inbox-claim.ts`, `usecase/event/reap-leases.ts` | 구현 |
| AC-016 | 동시 수정 | S6-2 | — | — | 미구현 |
| AC-017 | 읽기 모델 재구성과 순서 | S3-5, S6-5 | `modules/guestbook/test/integration/projector.test.ts` — `무작위 순서로 두 번씩 넣어도 순서대로 한 번 넣은 결과와 같다` | `modules/guestbook/src/usecase/event/guestbook-projector.ts` | 구현(일부) — 글 작성 이벤트의 순서·재전달까지. 재구성은 S6-5 |
| AC-018 | 신고 메모 보호와 열람 | S1-12, S6-8 | `packages/infra/test/integration/field-cipher-dump.test.ts` — 암호화한 열의 센티널은 없고, 덤프는 봉투와 평문 대조 센티널을 담고 있다 | `packages/infra/src/crypto/aes-gcm-field-cipher.ts` (FieldCipher — 위 시험은 pg_dump 평문 부재의 부분 근거다. outbox payload·`request_key`·로그·관리자 열람은 실제 ENC 컬럼이 생기는 S6-8 몫이라 상태는 올리지 않는다) | 미구현 |
| AC-019 | 쓰기 잠금 | S6-4 | — | — | 미구현 |
| AC-020 | 감사 기록의 원자성 | S1-14, S6-9 | `modules/events/test/integration/audit-writer.test.ts` — `record 직후에 장애를 주입하면 둘 다 없다`<br>`modules/events/test/detail-validator.test.ts` — `DetailValidator — 금지 키` | `modules/events/src/adapter/postgres/audit-writer.ts` (PostgresAuditWriter — 위 L3 시험은 시험이 만든 표를 "행위" 로 쓴다. 실제 usecase(guestbook 숨김·`moderation_action`)의 원자성은 S6-9 몫이라 상태는 `구현` 까지만) | 구현 |
| AC-021 | 접근 로그 프라이버시 | S8-7 | — | — | 미구현 |
| AC-022 | 세션 일괄 폐기 | S2-6 | `modules/identity/test/integration/revoke-sessions.test.ts` — `AC-022 폐기 뒤 기존 쿠키는 새 익명 세션으로 바뀐다` | `modules/identity/src/usecase/command/revoke-sessions.ts`, `apps/worker/src/compose/revoke-sessions.ts` | 구현(일부) — CLI·감사·멱등·롤백·기존 쿠키의 새 익명 세션까지. private 연결 `4401` 은 ws-gateway(S4) 몫이라 `검증` 이 아니다 |
| AC-023 | 모든 쓰기는 트랜잭션 | S1-4 | — | — | 미구현 |
| AC-024 | 컬럼 보호 등급 | S1-13 | `scripts/check-classification.test.ts` — `스키마의 컬럼이 맵에 없으면 미분류다` | `scripts/check-classification.ts` (픽스처 `scripts/fixtures/classification/`) · ENC 쓰기 경로 절반은 S1-12 몫 | 구현 |
| AC-025 | 운영 상태 지표와 경보 | S7-5, S7-6 | — | — | 미구현 |
| AC-026 | 보관 정지 | S6-10 | — | — | 미구현 |
| AC-027 | 비밀 스캔 | S1-15 | `scripts/secret-scan/detection.test.ts` — `합성 비밀 3종을 각각 다른 커밋에 넣으면 종료 1 이고 세 규칙이 모두 검출된다`<br>`scripts/gitleaks-config.test.ts` — `.gitleaks.toml — Discord 웹훅 규칙`<br>`scripts/pre-commit-hook.test.ts` — `gitleaks 가 있으면 스테이징 검사 인자로 부르고 그 종료 코드를 그대로 돌려준다` | `.gitleaks.toml` · `.github/workflows/ci.yml` `secret-scan` · `.githooks/pre-commit` (검출 시험은 gitleaks 바이너리가 있는 CI `secret-scan` 잡에서 돈다 — 2026-11-27 CI 통과로 `검증`. `.env`·`secrets/`·`incidents/` 미추적은 `.gitignore` 로 확인) | 검증 |
| AC-028 | 백업과 복구 | S8-4 | — | — | 미구현 |
| AC-029 | 감사 조회와 보관 | S6-9 | — | — | 미구현 |
| AC-030 | dead 재투입 | S6-7 | — | — | 미구현 |
| AC-031 | public/private 분리 연결 | S4-6 | — | — | 미구현 |
| AC-032 | 라이선스와 콘텐츠 고지 | S1-1 | `scripts/check-license.test.ts` — `AC-032 라이선스와 콘텐츠 고지` | `LICENSE` · `CONTENT-LICENSE.md` · `README.md` `## 라이선스` (G) | 검증 |
| AC-033 | 멱등 쓰기 | S3-2 | `apps/api/test/integration/entries.test.ts` — `같은 키는 저장한 응답을 다시 내고, 다른 본문은 422 다` | `apps/api/src/compose/guestbook-routes.ts`, `modules/guestbook/src/adapter/postgres/idempotency-store.ts` | 구현 |
| AC-034 | 필드 키 회전 | S1-12, S6-8 | — | — | 미구현 |
| AC-035 | 사고 대응 리허설 | S8-8 | — | — | 미구현 |
| AC-036 | 접근성 | S5-6 | — | — | 미구현 |
| AC-037 | 검색·공유와 오류 화면 | S5-2 | `apps/web/test/error-pages.test.tsx` — `[...rest] 의 generateMetadata 도 404 를 던진다` | `apps/web/src/app/[locale]/not-found.tsx`, `apps/web/src/app/[locale]/[...rest]/page.tsx`, `apps/web/src/app/[locale]/layout.tsx` | 구현(일부) — 페이지 제목과 404 화면. 검색·공유 메타(robots·sitemap·OG)는 없다 |
| AC-038 | 개인정보·쿠키 안내 | S5-2 | `apps/web/test/privacy.test.tsx` — `쿠키마다 기간이 정해진 값이다` | `apps/web/src/app/[locale]/privacy/page.tsx`, `apps/web/src/components/cookie-notice.tsx` | 구현(일부) — 화면과 문구(2026-12-28, ko·en 초안). 화면 단계(E2E) 시험 없음 |
| AC-039 | 서버 중단 시 정적 대체 페이지 | S8-3 | — | — | 미구현 |
| AC-040 | 동시 접속자 상한과 대기실 | S6-13, S9-6 | — | — | 미구현 |
