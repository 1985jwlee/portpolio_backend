# ADR-015: 타깃 서사, 모의 면책, 외부 참고 금지·비공개 범위
- 상태: Accepted
- 날짜: 2026-11-03
- 구현: 2026-12-22 기준 규칙으로 지키고 있다. README 상단에 모의 면책 문구가 있고, `git ls-files`에는 엔진 본체(`.claude/agents`·`skills` 등), `.claude/AGENT.md`, `.codex/`, `.agents/`가 없다. 결제 화면은 아직 없고, 사이트는 한국어 단일 최소판이다(영어는 S5-1 나머지, TD-17 17-4).
- 근거: 원 계획안 모순 #12, 면책, Part 3 / 인터뷰 R1-Q2, R2-Q1, R3-Q3

## 맥락
원 계획안은 타깃 포지션을 3개(Architect / Tech Lead / Full-Stack)로 잡아 서사가 흩어져 있었다. 결제·정산·포인트를 다루니 오해를 살 여지도 있다. 또 이 저장소에는 개발용 에이전트 시스템이 함께 들어 있어서 어디까지가 공개 범위인지 정리해야 했다.

## 결정

### 서사
**백엔드 중심 풀스택 엔지니어**로 정한다. 스타트업에서는 직책 타이틀보다 "혼자 끝까지 만드는 사람"이 더 설득력 있다. 서사는 "게임 9년 + 실시간/결제/인프라까지 혼자 설계·구현·배포"다. Unity 경력은 이력서 경력란과 README의 배경 문단에서 드러낸다(ADR-004).

### 대상 독자
여러 스타트업의 채용 담당자와 방문자. 사이트는 웹 전용이고 한국어와 영어로 낸다.

### 모의 면책
결제·정산·포인트는 모두 모의(시뮬레이션)/테스트넷이고 실제 금전 거래는 없다. README 상단과 결제 관련 화면에 이를 적는다. 실제 돈이나 환전할 수 있는 재화가 없으므로 사행성·금융 규제 우려는 이 표기로 충분하다고 본다.

### 범위 규칙
| 규칙 | 내용 |
|---|---|
| 외부 프로젝트 비참고 | 이 저장소 밖의 다른 프로젝트나 구성은 구현할 때 참고하지 않는다. 필요한 지식은 이 저장소의 문서와 스킬에서 얻는다 |
| 에이전트 시스템 부분 추적 | 개발용 에이전트 시스템은 사이트나 README에서 소개하지 않는다. 아래 '추적 범위' 표를 따른다 |
| 프로젝트 목록 페이지 없음 | 사이트는 이 프로젝트 자체가 작품이다 |

### 추적 범위 (2026-12-22 기준)
| 구분 | 대상 |
|---|---|
| 추적한다 | `.claude/`의 설정과 프로젝트 고유 데이터(`settings.json`, `check-rules.json`, `regression-replay.json`, `file-index-ignore`), `CLAUDE.md`. 검증 데이터는 `docs/domains/verification.json`으로 옮겨 추적한다 |
| 추적하지 않는다 | 에이전트·스킬·규약·스크립트 같은 엔진 본체(`.claude/agents`, `commands`, `agent-rules`, `reference`, `rules`, `scripts`, `skills`), `.agents/`, `.codex/`, 실측 기록(`agent-system-measurements.md`) |
| 로컬 전용 | 파이프라인 지식 DB `.claude/kb/pipeline-kb.db`. 작업 기록이라 공개 저장소에서 추적하지 않는다(사용자 결정 2026-12-22). 예전 커밋에는 남아 있다. 에이전트 운영 가이드 `AGENT.md`. 추적하지 않고 공개 저장소에 두지 않는다(사용자 결정 2026-11-06, 에이전트 파이프라인은 공개하지 않는다는 방침을 다시 확인). 지금은 저장소 밖 `~/.claude/rules/AGENT.md`에 두고 `CLAUDE.md`가 그 경로를 가리킨다 |

엔진 본체는 다른 프로젝트에서 다시 가져와 쓴다. `.gitignore`가 `.claude/*`를 막고 추적 대상만 예외로 연다. `.claude/kb/pipeline-kb.db`는 S1-1(`55633de`)부터 `git add -f`로 넣어 추적했지만, 2026-12-22에 추적을 멈췄다. 파일은 로컬에 두고 `.claude/*` 규칙으로 계속 무시된다. 이 파일을 아직 추적하던 체크아웃에서 이 변경을 pull하면, 파일이 깨끗할 때는 로컬 파일이 지워지고 고친 상태일 때는 pull이 거부된다. 그래서 pull 전에 `.claude/kb` 폴더를 통째로 복사해 두고, pull 뒤에 되돌린다. 아래 절차는 `main` 브랜치에서 sh(Linux, macOS, WSL, Git Bash)로 돌린다. 시작하기 전에 지식 DB를 쓰는 파이프라인을 멈춘다. 폴더째 복사하는 것은 `-wal`·`-shm` 파일까지 같이 남기려는 것이다.

```sh
git fetch origin && \
! git rev-parse -q --verify MERGE_HEAD >/dev/null && \
test -f .claude/kb/pipeline-kb.db && \
test -z "$(git status --porcelain --untracked-files=no -- . ':(exclude).claude/kb/pipeline-kb.db')" && \
kblog=$(git log --oneline origin/main..HEAD -- .claude/kb/pipeline-kb.db) && test -z "$kblog" && \
test ! -e ~/pipeline-kb.bak && \
cp -a .claude/kb ~/pipeline-kb.bak && \
git checkout HEAD -- .claude/kb/pipeline-kb.db && \
{ git pull --no-rebase --no-edit || { if git rev-parse -q --verify MERGE_HEAD >/dev/null; then git merge --abort; fi; mkdir -p .claude/kb; cp -a ~/pipeline-kb.bak/. .claude/kb/; false; }; } && \
mkdir -p .claude/kb && cp -a ~/pipeline-kb.bak/. .claude/kb/ && \
echo "완료: 확인한 뒤 rm -rf ~/pipeline-kb.bak" || { echo "중단: 아래 '멈췄을 때'를 본다"; false; }
```

- 각 줄은 `&&`로 이어져 있어서 한 단계가 실패하면 거기서 멈추고 `중단`을 출력한다. 이때 종료 코드도 1이라 다른 명령과 이어 써도 뒤 명령이 돌지 않는다. 백업 복사가 실패하면 `git checkout`까지 가지 않는다.
- 둘째 줄은 병합이 진행 중이면(`MERGE_HEAD`가 있으면) 아무것도 하지 않고 멈춘다. 직접 시작한 병합을 절차가 끊어 버리지 않게 하려는 것이다.
- 셋째 줄은 `.claude/kb/pipeline-kb.db`가 있는지 본다. 없으면 `-wal`·`-shm`만 복원되는 일을 막으려고 멈춘다.
- 넷째 줄은 `pipeline-kb.db` 말고 다른 추적 파일에 커밋하지 않은 변경이 있으면 멈춘다. pull과 겹치지 않는 변경이어도 막는다. 겹치는지 미리 알 수 없어서 보수적으로 막는 것이다.
- 다섯째 줄은 로컬 커밋이 이 파일을 건드렸는지 본다. 건드렸으면 pull이 `CONFLICT (modify/delete)`로 멈추므로 이 절차를 쓰지 말고 그 커밋부터 정리한다. `git log` 자체가 실패해도(예: `origin/main`이 없을 때) 여기서 멈춘다.
- 여섯째 줄은 백업 위치 `~/pipeline-kb.bak`이 이미 있으면 멈춘다. 이전 백업을 덮거나 그 안에 폴더를 겹쳐 만들지 않게 하려는 것이다.
- `git checkout HEAD --`는 인덱스에 올려 둔(`git add`) 변경까지 HEAD 버전으로 되돌려서, 그 때문에 pull이 거부되지 않게 한다. 편집본은 이미 백업에 있다. 대신 되돌린 뒤에는 `git add` 상태가 풀리고 내용만 남는다.
- pull이 실패하면(네트워크, 같은 이름의 추적되지 않은 파일, 로컬 커밋과 겹치는 병합 충돌 등) 절차가 먼저 진행 중인 병합을 `git merge --abort`로 끊고, 그다음 백업을 `.claude/kb`에 되돌려 놓고 멈춘다. 순서가 반대면 abort가 db를 HEAD 버전으로 다시 덮는다.

**멈췄을 때.** `중단`이 나오면 백업 `~/pipeline-kb.bak`은 그대로 두고, 먼저 `.claude/kb/pipeline-kb.db`가 고친 내용 그대로인지 본다. 파일이 없거나 HEAD 버전으로 돌아가 있으면(되돌리는 `cp`가 실패한 경우) `cp -a ~/pipeline-kb.bak/. .claude/kb/`로 다시 되돌린다. 이번 실행이 백업까지 갔다가 멈췄다면 이 명령은 몇 번 쳐도 안전하다. 병합 충돌로 멈췄어도 `git merge --abort`를 손으로 치지 않는다. 절차가 이미 끊었다. `git status`에 병합 중이라고 나오면(abort가 실패한 경우) 백업이 남아 있는지 먼저 확인하고, `git merge --abort` 뒤에 같은 `cp`로 되돌린다. 백업은 db가 고친 내용과 같다는 것을 확인한 뒤에만 지운다. 멈춘 원인(진행 중이던 병합, 다른 파일의 변경, 겹치는 로컬 커밋, 네트워크 등)을 정리하고 `rm -rf ~/pipeline-kb.bak`으로 백업을 지운 뒤 처음부터 다시 돌린다. 백업을 지우지 않으면 여섯째 줄에서 다시 멈춘다.

**끝났을 때.** `완료`가 나오면 지식 DB가 열리는지 확인한 뒤 `rm -rf ~/pipeline-kb.bak`으로 백업을 지운다.

- 임시 저장소에서 열네 경우를 시험했다(더미 파일, 실제 SQLite는 아님). 깨끗한 경우, 고친 경우, 고친 파일을 `git add`한 경우, 이 파일과 상관없는 로컬 커밋으로 병합 커밋이 생기는 경우는 `완료`, 종료 코드 0이었고 파일 내용과 `-wal`이 남고 추적되지 않았다. 로컬 커밋이 이 파일을 건드린 경우, 백업 위치가 이미 있는 경우, 다른 추적 파일에 고친 것이 있는 경우, db 파일이 없는 경우는 아무것도 바꾸지 않고 `중단`, 종료 코드 1이었다. pull이 실패한 경우와 로컬 커밋이 README처럼 원격과 같은 파일을 바꿔 병합이 충돌한 경우는 병합이 끝난 상태(MERGE_HEAD 없음)에서 db와 `-wal`이 편집본으로 돌아온 채 종료 코드 1로 멈췄다. `origin/main`이 없는 경우는 다섯째 줄에서 멈췄다. `git merge --no-commit`으로 병합을 시작해 둔 경우는 둘째 줄에서 멈췄고, 병합 상태와 스테이지한 내용이 그대로 남았다. 되돌리는 `cp`만 실패하게 만든 두 경우(깨끗한 pull, 충돌한 pull)는 `중단`, 종료 코드 1로 멈추고 백업이 남았으며, 위의 `cp` 명령을 한 번 치자 db와 `-wal`이 편집본으로 돌아왔다.
- `git rm --cached`로 인덱스에서만 빼는 방법은 앞으로 감기(fast-forward)일 때만 통하고, 병합이 필요하면 pull이 거부된다.

## 대안과 기각 이유
- **Architect / Tech Lead 포지션**: 스타트업에서는 설득력이 약하다.
- **면책 없이 진행**: 오해를 살 수 있다.

## 결과
- 얻는 것: 서사가 하나로 모이고, 법적 위험과 오해가 줄고, 공개 범위가 분명해진다.
- 치르는 것: 클론한 곳에는 엔진 본체와 `AGENT.md`가 없다. 2026-12-05부터 `settings.json`에 훅이 없어서 클론 직후 없는 스크립트를 부르며 깨지는 일은 없다. 다만 `CLAUDE.md`가 가리키는 전역 경로(`~/.claude/rules/AGENT.md`, `~/.claude/agent-rules/`)는 그 기기에 엔진을 따로 설치하기 전까지 비어 있다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 클론한 기기에 엔진이 없어 규칙 참조가 비어 있음 | 저장소 코드와 시험은 엔진 없이 돈다. 에이전트 작업이 필요하면 그 기기에 엔진을 먼저 설치한다. 흡수 원본은 다른 프로젝트 쪽 엔진이다 |
| 무시 규칙이 있는데도 비밀값이 추적됨 | 커밋 전에 스테이징 목록을 본다. `.codex/omniroute.env`는 따로 한 번 더 무시한다. CI `secret-scan`(gitleaks)이 전체 이력을 검사한다 |
| 면책 누락 | 결제 화면과 README 상단 점검표에 넣는다 |

## 검증 방법
공개 전 점검표로 본다.
- README 면책 문구, 결제 화면 표기
- 비밀값이 없는지
- 엔진 본체가 추적되지 않는지: `git ls-files`에 `.claude/skills`, `.claude/agents`, `.claude/AGENT.md`, `.codex`, `.agents`가 없어야 한다(2026-12-22 확인)
- 추적 대상 파일에 다른 프로젝트 이름이 없는지

## 실서비스라면
실제 돈이 오가면 라이선스와 정산 법규를 먼저 검토해야 한다.

## 재검토 조건
타깃을 바꿀 때, 실제 금전 요소를 들일 때.

## 관련 ADR
ADR-004, ADR-008, ADR-011

## 개정 이력
| 날짜 | 변경 | 이유 |
|---|---|---|
| 2026-11-06 | 추적 대상 목록에서 `.claude/AGENT.md`를 뺐다. `AGENT.md`는 로컬 전용(추적하지 않음, 공개 저장소에 두지 않음)이다. 이미 커밋된 이력의 제거는 문서 밖 별도 작업으로 처리한다 | 사용자 결정 2026-11-06. 에이전트 파이프라인을 공개하지 않기로 다시 확인했다 |
| 2026-12-22 | 구현 현황을 적었다. 추적 범위를 실제 저장소에 맞추고(`verification.json`은 `docs/domains/`로 이동, `AGENT.md`는 전역 경로), `settings.json`에서 훅이 빠진 사실에 맞춰 '클론 직후 훅이 깨진다'는 서술을 고쳤다 | 커밋 `3ab2fae`(#18), `CLAUDE.md` |
| 2026-12-22 | `.claude/kb/pipeline-kb.db`의 추적을 멈추고 로컬 전용으로 옮겼다. 이력은 다시 쓰지 않았다. 기존 체크아웃은 pull 전에 파일을 복사해 두고 pull 뒤 되돌린다(본문의 절차) | 사용자 결정 2026-12-22(작업 기록 DB를 공개 저장소에 두지 않는다) |
