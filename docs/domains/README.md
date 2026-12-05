# docs/domains — 도메인 문서 정본

이 저장소의 도메인 지식 정본. `CLAUDE.md` 표에는 포인터만 둔다.

| 문서 | 언제 펼치는가 |
|---|---|
| [tech-stack.md](tech-stack.md) | 무엇으로 만드는지(런타임·프레임워크·도구·버전)와 **구현 초기 검증 관문** 을 확인할 때. 의존성을 추가·교체하기 전에 |
| [verification.json](verification.json) | **이 저장소의 검증 진입점** — 무엇을 어떤 순서·등급으로 돌리는가(러너 `~/.claude/scripts/verify-run.ts` 가 읽는 매니페스트). 검증 레인을 더하거나 바꿀 때 · 검증이 "불가"로 나올 때 |
| [architecture.md](architecture.md) | 구성 요소·경계·요청/이벤트 흐름·신뢰 경계·배포 토폴로지·장애 모드를 확인할 때. **모듈을 추가하거나 의존을 바꾸기 전에** |
| [database-schema.md](database-schema.md) | 테이블·제약·인덱스·보관 정책을 확인할 때. **마이그레이션을 쓰기 전에** |
| [tech-debt.md](tech-debt.md) | 알면서 미룬 것(기술부채 TD-n)의 담당·기한·닫는 방법을 확인할 때. **작업 계획을 세우기 전, `check-purity`·`arch` 를 건드리기 전, S1-6·S2-1 시작 전에** |
| [design/](../design/00-system-overview.md) | 구현 수준 설계 묶음(00~12): 저장소 골격, API·WS·이벤트 계약, 인증, 프론트, 시험, CI/CD, 보안, 구현 계획, 콘텐츠 |
| 결정 기록 | [`../adr/`](../adr/README.md) — 왜 그렇게 정했는가 |
