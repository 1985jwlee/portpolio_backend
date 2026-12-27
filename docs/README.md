# 문서 지도

`README.md` 에 있던 저장소 안내를 옮긴 문서다(2026-12-28).

| 경로 | 내용 |
|---|---|
| `docs/adr/` | 결정 기록 (인덱스: `docs/adr/README.md`) |
| `specs/portfolio-site.spec.md` | M1 요구사항(EARS)·인수 기준·가정·결정 로그 |
| `docs/design/` | 구현 수준 설계 (출발점: [00 전체 시스템·공통 규약](design/00-system-overview.md)). 저장소 골격 [01](design/01-repository-structure.md) · 개발 환경 [02](design/02-dev-environment.md) · API [03](design/03-api-contract.md) · WebSocket [04](design/04-ws-protocol.md) · 이벤트 [05](design/05-event-catalog.md) · 인증 [06](design/06-auth.md) · 프론트엔드 [07](design/07-frontend.md) · 시험 [08](design/08-test-strategy.md) · CI/CD [09](design/09-ci-cd.md) · 보안 [10](design/10-security.md) · 구현 계획 [11](design/11-implementation-plan.md) · 콘텐츠 [12](design/12-content.md) · 보안사고 대응 [13](design/13-incident-response.md) · SEO·오류 화면 [14](design/14-seo-and-error-pages.md) · 시각 디자인 [15](design/15-visual-design.md) · 서버 중단 대체 페이지 [16](design/16-outage-fallback-page.md) · 모의 면책·약관 초안 [17](design/17-mock-disclaimer-and-terms-draft.md) · 핫 캐시·몰림 대응 [18](design/18-hot-cache-and-surge-control.md) · 배포 런북 [19](design/19-live-deploy-runbook.md) |
| `docs/design/features/` | 기능 단위 상세 설계: [기능 카탈로그](design/features/00-feature-catalog.md)와 모듈별 F10~F17(클래스·시퀀스·순서도) |
| `docs/domains/` | 도메인 문서 정본: [기술 스택](domains/tech-stack.md), [아키텍처](domains/architecture.md), [데이터베이스 구조](domains/database-schema.md), [기술부채](domains/tech-debt.md), [리스크](domains/risks.md) |
| `.claude/`(일부), `CLAUDE.md` | 개발용 설정·검증 데이터 일부만 추적한다. `~/.claude/rules/AGENT.md`(에이전트 운영 가이드)와 에이전트·스킬 등 엔진 본체, `.codex/`, `.agents/` 는 **추적하지 않는다**(`.gitignore`, 로컬 전용) |
| `docs/roadmap.md` | [목적, 목표, 진행 상태, 로드맵](roadmap.md) |
| `docs/development-process.md` | [개발 방식](development-process.md) — 사람과 AI 의 역할, 증거 위치 |
| `docs/traceability.md`, `docs/deviation-log.md` | [추적표](traceability.md), [설계 대비 구현 편차 로그](deviation-log.md) |
| `docs/portfolio/screenshots/` | [사이트 화면 3장](portfolio/screenshots/README.md) — 실제 빌드이지만 `/api/me` 응답은 촬영용 고정값이다. UI 가 바뀌면 `bun run screenshots` 로 다시 찍는다 |
