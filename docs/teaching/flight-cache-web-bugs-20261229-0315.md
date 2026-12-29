# 코드 해설 — 병합 캐시 `getOrLoad` 와 웹 버그 8건 (#53~#60)

> 작성 시점: 2026-12-29, 커밋 전 작업 트리(`main` 1279807 위의 변경) 기준이다. 코드는 전부 AI 가 작성했고 사용자가 직접 쓴 블록은 없다.

## TL;DR — 이 변경을 한 문장으로

- 캐시 포트에 "같은 키의 동시 읽기를 하나로 합치는" `getOrLoad` 를 더하고(아직 쓰는 곳은 없다), 공개 사이트의 404·방명록 폼·머리말·이름 버그 8건을 고쳤다.

| 무엇 | 어디 |
|---|---|
| 병합 읽기 | `packages/infra/src/memory/memory-key-value-cache.ts:70` (testkit 사본 `packages/testkit/src/fake-ports.ts:167`) |
| #53 #56 404·제목 | `apps/web/src/proxy.ts:24`, `apps/web/src/app/[locale]/` |
| #54 #55 #58 폼 | `apps/web/src/components/guestbook/compose-form.tsx`, `apps/web/src/hooks/use-post-entry.ts:45` |
| #57 머리말 | `apps/web/src/styles/app.css:116` |
| #59 #60 이름 | `apps/web/src/components/user-name.tsx`, `apps/web/src/lib/name-rule.ts:11` |

## 전체 그림

**두 트랙은 파일이 겹치지 않는다.** 하나는 뒤의 작업을 위한 부품이고, 하나는 지금 방문자가 겪는 버그다.

**트랙 A.** 설계(S4-8)의 병합 캐시 중 "병합"과 "시간 제한"만 만들었다. 300명이 동시에 같은 목록을 달라고 하면 DB 를 300번 읽는 대신 한 번 읽고 나눠 주는 장치다. 결과는 저장하지 않는다(보존 0초). 저장, 논리 만료, 첫 페이지 연결은 S6-11 몫이다. **프로덕션에서 `getOrLoad` 를 부르는 코드는 0곳**이라 운영 동작은 바뀌지 않는다.

**트랙 B.** 배포된 사이트에서 확인한 이슈 8건이다. 이슈 본문의 원인 추정은 코드에서 모두 맞았다. #55 는 원인이 하나 더 있었고, #56 의 404 제목은 두 파일을 함께 고쳐야 나왔다.

**확인된 것과 아닌 것.**

- 확인: `bun test` 2196 통과, `verify:local`(실제 스택과 브라우저 장면) 통과. 이 문서를 쓰면서 캐시 계약 시험과 웹 시험 431건을 다시 돌려 모두 통과했다.
- 아직: CI 의 web 이미지 스모크(푸시 뒤에만 돈다), 실제 화면 낭독기, Safari·Firefox, 배포 뒤 `live:check`.

## 코드 블록별 해설

### packages/infra/src/memory/memory-key-value-cache.ts — `getOrLoad`

- **목적**: 같은 키를 읽는 동안 온 요청을 그 읽기에 태운다.
- **핵심 개념**: *single-flight(병합)*. "값"이 아니라 "지금 진행 중인 `Promise`"를 `Map` 에 잠깐 둔다. 읽기가 끝나면 지운다.
- **코드**:
  ```ts
  const running = this.#inFlight.get(key);
  if (running !== undefined) {
  	this.#joined += 1;
  	return running;
  }
  ```
  ```ts
  const flight: Promise<V> = Promise.race([
  	Promise.try(() => load(signal)),
  	timedOut,
  ]).finally(() => {
  	// 무효화 뒤에 새로 등록된 읽기는 지우지 않는다.
  	if (this.#inFlight.get(key) === flight) {
  		this.#inFlight.delete(key);
  	}
  });
  ```
- **한 줄 해설**:
  - 조회와 등록 사이에 `await` 가 없다. JavaScript 는 한 번에 한 흐름만 돌아서, `await` 만 없으면 락 없이 "원본 1회"가 보장된다.
  - `Promise.race` 는 원본과 시간 제한 중 먼저 끝난 쪽을 택한다. 원본이 신호를 무시해도 대기자는 풀린다.
  - `Promise.try` 는 `load` 가 `Promise` 를 돌려주기 전에 바로 던져도 "거부된 `Promise`" 로 바꾼다. 빼면 예외가 `getOrLoad` 밖으로 튀어나간다.
  - `=== flight` 비교가 핵심이다. 아래 순서를 막는다. A 읽기 진행 중, `invalidate`, B 읽기 시작, A 가 늦게 끝나며 B 의 키를 지움, C 가 B 에 못 타고 원본을 또 부름.
- **의도한 동작**: `invalidate(key)` 는 저장값과 진행 중 키를 함께 지운다(`:120-123`). 이미 기다리던 호출은 옛 결과를 받고, 그 뒤 호출은 새로 읽는다. 저장이 없으므로 "세대 번호" 같은 장치는 필요 없다.
- **수정 포인트**: 계약 설명은 `packages/kernel/src/ports/key-value-cache.ts` 의 주석이다. 동작을 바꾸면 **이 어댑터, testkit 의 `FakeKeyValueCache`, 계약 시험** 셋을 함께 고친다. testkit 은 infra 를 임포트할 수 없어 코드가 두 벌이고, 어긋남은 같은 시험 묶음이 잡는다.
- **엣지케이스/주의**:
  - 뒤에 합류한 호출의 `load`·`timeoutMs` 는 버려진다. 제한 시간은 첫 호출 때부터 흐르므로, 늦게 탄 호출은 남은 시간만큼만 기다린다.
  - 모두 **같은 객체 참조**를 받는다. 받은 값을 고치면 다른 요청에도 보인다.
  - 키에는 범위(`public` 또는 행위자)를 넣는다. 빠뜨리면 남의 값을 받는다. 방명록 목록의 `isMine` 은 사람마다 달라 특히 조심해야 한다.
  - **`signal` 은 읽기가 성공한 뒤에도 `timeoutMs` 에 중단된다.** `AbortSignal.timeout` 은 취소할 수 없기 때문이다. 직접 돌려 확인했다(성공 뒤 `abort` 1회). `load` 안에서 신호에 "DB 질의 취소"를 걸고 떼지 않으면, 그 연결을 다시 빌린 다른 요청의 질의가 취소될 수 있다. S6-11 전에 `AbortController` + `clearTimeout` 으로 바꾼다(`docs/domains/tech-debt.md` 25-2).
  - 지금의 DB 읽기는 `signal` 을 받지 않는다. 시간이 넘어도 옛 질의는 계속 돈다(25-3).
  - 진행 중 키에는 상한이 없다. 시간 제한이 크기를 묶고, 밀어내면 병합이 깨진다.

### packages/infra/test/contract/key-value-cache.contract.ts — 계약 시험과 kernel 버전

- **목적**: 두 구현이 같은 약속을 지키는지, 그리고 시험이 병합 유무를 실제로 구별하는지 본다.
- **핵심 개념**: *계약 시험*은 인터페이스 하나를 여러 구현에 똑같이 돌리는 시험 묶음이다.
- **코드** (`key-value-cache.test.ts` 의 병합을 끈 변형):
  ```ts
  return load(AbortSignal.timeout(options.timeoutMs));
  ```
- **한 줄 해설**:
  - `loadConcurrently` 가 300건을 넣고 원본 호출 수를 센다. 정상 구현은 1, 병합을 끈 하위 클래스는 300 이다. "1"이라는 기준이 병합 없이는 채워지지 않는다는 증거다.
  - 시간 초과는 `jest.useFakeTimers()` 로 999ms(대기 중)와 1000ms(실패)를 가른다. 실제로 기다리지 않는다. testkit `FakeClock` 은 `AbortSignal.timeout` 을 움직이지 못한다.
- **의도한 동작**: 포트에 메서드를 더하면 `packages/kernel` 이 3.0.0 에서 3.1.0 이 된다. CI 가 `contract.lock.json` 의 해시로 "내용이 바뀌었는데 버전을 안 올린 것"을 잡는다.
- **수정 포인트**: 포트 파일을 고치면 주석 한 글자까지 확정한 뒤 `bun run check:contract-version --update` 를 돌린다. 해시가 소스 바이트라 주석만 바뀌어도 어긋난다. `bun.lock` 의 버전 줄도 함께 맞춘다.

### apps/web/src/proxy.ts 와 app/[locale]/ — 404 와 탭 제목 (#53 #56)

- **목적**: 점(`.`)이 든 없는 주소도 번역된 404 와 CSP 를 받고, 페이지마다 제목이 다르게 한다.
- **핵심 개념**: *matcher* 는 "어떤 주소에서 proxy(언어 처리·CSP)를 돌릴지"를 정하는 정규식이다. `(?!...)` 는 "이것으로 시작하면 제외"다.
- **코드**:
  ```ts
  matcher: ["/((?!api|healthz|readyz|metrics|_next|_vercel|favicon\\.ico).*)"],
  ```
  ```ts
  export function generateMetadata(): never {
  	notFound();
  }
  ```
- **한 줄 해설**:
  - 전에는 `.*\\..*` 로 점 든 주소를 모두 뺐다. 그래서 `/ko/v1.0` 이 언어 처리를 건너뛰고 영어로 떨어졌다. 이제 `favicon.ico` 만 뺀다.
  - 언어를 모르는 `/no-such-file.txt` 는 `/ko/no-such-file.txt` 로 넘어가 평소의 404 를 본다. 병기 404 화면 대신 사용자가 고른 방식이다.
  - 404 제목은 **두 파일이 함께** 있어야 한다. `not-found.tsx` 를 빼면 응답 HTML 부터 사이트 이름만 나온다. `[...rest]` 쪽을 빼면 HTML 은 맞다가 브라우저에서 스크립트가 돈 뒤 바뀐다.
  - 레이아웃의 `title: { default, template }` 이 `방명록 · portfolio` 모양을 만든다.
- **의도한 동작**: CI 의 web 스모크(`.github/workflows/build.yml:205-217`)가 제목 5개와 `/en/v1.0` 의 CSP nonce 를 본다. 404 본문을 봐야 해 `curl -f` 를 쓰지 않고, `pipefail` 셸이라 `grep -q` 대신 출력을 버린다.
- **수정 포인트**: **`app/` 루트에 파일(`robots.ts`·`sitemap.ts`·아이콘)을 만들면 matcher 제외 목록에 넣는다.** 안 넣으면 `/robots.txt` 가 `/ko/robots.txt` 로 넘어가 404 가 된다. 라우트 함수를 직접 부르는 시험은 이 실패를 못 보므로 HTTP 요청으로 확인한다.
- **엣지케이스/주의**:
  - `/apiary` 처럼 `api` 로 시작하는 주소는 여전히 제외돼 CSP 가 없다(기존 부채 18-13).
  - 페이지의 `generateMetadata` 에서 `params` 의 `locale` 을 `getTranslations` 에 그대로 넘기면 빌드 타입 검사가 실패한다. 이름공간만 넘긴다.

### apps/web — 거절 표시 거두기와 글자 수 초과 (#54 #58)

- **목적**: 서버가 거절한 칸을 고치면 빨간 표시가 사라지고, 500자를 넘으면 넘었다고 알린다.
- **코드** (`use-post-entry.ts:45-50`):
  ```ts
  return state.status === "rejected" &&
  	state.failure.code === REJECTION_CODE[field]
  	? { status: "idle", restarted: false }
  	: state;
  ```
- **한 줄 해설**:
  - **고친 칸의 거절 코드일 때만** 지운다. 429(속도 제한)·401·쓰기 잠금까지 지우면 대기 초와 안내가 사라진다.
  - 해당 없으면 받은 객체를 그대로 돌려준다. React 는 같은 참조면 다시 그리지 않는다.
  - `limitNotice`(`lib/guestbook.ts:71`)는 501자부터 `overLimit`, 451~500자는 `nearLimit` 이다. 반환값이 곧 번역 키다. 500자 경계는 `checkBody` 의 `too_long` 과 같아야 한다.
- **의도한 동작**: `overLimit` 이면 카운터에 `err` 클래스, 입력란에 `aria-invalid`, 낭독기용 `role="status"` 에 "넘었습니다"가 붙는다. 프로필 이름 칸(`profile-dialog.tsx`)도 같은 방식으로 거절을 거둔다.
- **수정 포인트**: 새 서버 거절 코드를 특정 칸에 붙이려면 `REJECTION_CODE` 와 `compose-form.tsx` 의 `nameError`·`bodyError` 를 함께 본다.
- **엣지케이스**: 설계 문서는 "450자 도달 시" 안내라고 적지만 코드는 451자부터다. 변경 전부터 그랬고 그대로 두기로 결정했다.

### apps/web/src/components/guestbook/compose-form.tsx — 초점 유지 (#55)

- **목적**: 전송·거절·재전송을 거쳐도 키보드 초점이 폼 안에 남는다.
- **핵심 개념**: `disabled` 는 초점을 거둬 간다. `aria-disabled` 는 "지금 못 쓴다"고 **알리기만** 하고 초점도 클릭도 그대로다.
- **코드**:
  ```ts
  onClick={() => {
  	if (wait > 0) return;
  	post.restart();
  }}
  ```
  ```ts
  if (wasUnsure.current === unsure) return;
  wasUnsure.current = unsure;
  if (document.activeElement === document.body) {
  	actions.current?.querySelector("button")?.focus();
  }
  ```
- **한 줄 해설**:
  - `aria-disabled` 로 바꾸면 **막는 책임이 코드로 온다.** 제출은 `onSubmit` 의 조건(`:74`), 두 버튼은 `onClick` 의 `wait > 0` 가드(`:218`, `:230`)가 유일한 방어다.
  - 두 번째 원인: 전송 결과를 모르는 상태로 오갈 때 버튼이 통째로 교체돼 초점이 `body` 로 간다. 위 effect 가 첫 버튼에 되돌린다.
  - `wasUnsure` 비교가 없으면 페이지를 열자마자 초점을 훔친다(처음에도 `activeElement` 가 `body` 다).
- **의도한 동작**: 사용자가 다른 곳으로 초점을 옮겼으면 건드리지 않는다.
- **수정 포인트**: **버튼을 새로 더하거나 잠금 조건을 바꾸면 `aria-disabled` 와 처리기 가드를 짝으로 쓴다.** 모양은 `app.css` 의 `.btn[aria-disabled="true"]`(`:239`)가 낸다.
- **흔한 실수**:
  - 버튼 하나의 `type` 만 바꿔 재사용하기. 클릭 처리 중 `submit` 으로 바뀌면 브라우저가 폼을 보낸다.
  - `isDisabled()` 만 보는 시험. Playwright 는 `aria-disabled` 도 참으로 보므로 가드를 지워도 통과한다. 키로 눌러 동작을 본다(`scripts/verify-local/browser.ts:365-375`).

### apps/web/src/styles/app.css — 머리말 위치 고정 (#57)

- **목적**: 로그인 확인 전후로 언어·테마 버튼과 본문이 밀리지 않게 한다.
- **핵심 개념**: *flex-basis/grow*. 영역 크기를 안의 글자가 아니라 "남는 공간"이 정하게 하면, 내용이 바뀌어도 주변이 움직이지 않는다.
- **코드**:
  ```css
  .auth-menu {
  	flex: 1 1 0;
  	min-width: 0;
  	min-height: 2.5rem;
  ```
  ```css
  .auth-menu:has(> .err) {
  	flex-wrap: wrap;
  }
  ```
- **한 줄 해설**:
  - `flex: 1 1 0` 은 "내용 폭 0에서 시작해 남는 칸을 차지"다. `min-width: 0` 이 있어야 긴 내용이 칸을 밀지 않는다.
  - 이름은 2~20자라 "자리를 미리 잡기"로는 로그인 사용자까지 막을 수 없었다. 긴 이름은 말줄임한다.
  - `:has(> .err)` 의 `>` 가 필요하다. 닫힌 이름 변경 대화상자 안에 항상 `.err` 가 있어, 빼면 로그인 사용자에게 줄바꿈이 켜진다.
- **의도한 동작**: 눈에 보이는 변화가 있다. 넓은 화면에서 언어·테마 버튼이 메뉴 바로 옆으로 온다. 640~약 880px 에서는 도구 줄이 둘째 줄이다.
- **수정 포인트**: `.header-tools`(`:116`), `.auth-menu`(`:125-147`), 40rem 미만(`:361`). 머리말에 요소를 더하면 `flex: 1 1 37rem` 의 37rem 을 다시 본다.
- **엣지케이스**: 배치는 브라우저 없이 계산되지 않아 **CI 가 지키지 않는 유일한 버그**다. 로컬 장면 `noShiftOnSignIn`(폭 500·700·1280, 한국어)만 본다.

### apps/web — 손님 이름과 사이트 이름 (#59 #60)

- **목적**: 영어 화면에서 `손님-3fa9` 를 `Guest-3fa9` 로 보이고, 사이트 이름을 `portfolio` 로 통일한다.
- **코드** (`name-rule.ts:12`, `user-name.tsx:14`):
  ```ts
  return /^손님-([0-9a-f]{4})$/.exec(name)?.[1];
  ```
  ```ts
  const suffix = guest ? guestSuffix(name) : undefined;
  ```
- **한 줄 해설**:
  - **저장값은 바꾸지 않고 그리는 글자만 바꾼다.** 신분 비교 같은 로직은 원래 이름을 계속 쓴다.
  - `guest` 를 넘기는 곳만 변환한다. 로그인 사용자의 이름은 모양이 같아도 그대로다.
  - 사이트 이름은 화면 4곳과 `scripts/live-check.ts:154` 를 바꿨다. 저장소·패키지·도메인 이름 `portpolio_backend` 는 그대로다. 옛 검사 문자열은 바닥글의 저장소 주소에도 걸려 이름과 상관없이 통과하고 있었다.
- **수정 포인트**: 손님 이름 형식은 `modules/identity/src/service/anonymous-name-policy.ts:17` 이 정한다. 거기를 바꾸면 `guestSuffix` 도 바꾼다. 안 바꾸면 오류 없이 영어 화면에 한국어 이름이 다시 나온다.
- **엣지케이스**:
  - 방문자가 이름 칸에 직접 `손님-3fa9` 를 써도 영어 화면에서 `Guest-3fa9` 다(25-1, 나중에 고침).
  - **`live:check` 는 새 web 이미지가 배포되기 전까지 운영 주소에서 `ssr` 이 실패한다.** 옛 이미지로 롤백해도 같다. 롤백 실패가 아니다.

## 바뀐 과정에서 배울 것

**계획과 구현이 각각 한 번씩 고쳐졌다.** 지금 코드는 마지막 판이다.

1. **무효화를 주석으로만 처리하려 했다.** 첫 계획의 `invalidate` 는 진행 중 읽기를 그대로 두었다. 계획 반박 단계가 "쓰고 무효화한 직후의 읽기가 옛 값을 받는 동작이 계약으로 굳는다"(RT-1)고 지적했다. 키를 잊게 바꾸자 "옛 읽기가 새 읽기의 키를 지우는" 문제가 따라왔고 `=== flight` 비교가 생겼다. 교훈: 상태를 지우는 길을 하나 더하면, 늦게 도는 정리 코드가 남의 것을 지우지 않는지 본다.
2. **선택이 바뀌었는데 옛 선택의 코드가 남았다.** 첫 계획은 병기 루트 404 를 추천했고, 대안으로 거론된 `global-not-found` 는 빌드해 보니 이 앱에서 불리지 않았다(RT-2). 사용자는 `/ko`·`/en` 넘김을 골랐다. 그때 matcher 둘째 줄 `/(ko|en)/:path*` 가 남았는데, 첫 패턴이 이미 덮어 빼도 시험이 통과했다. 리뷰 세 곳이 짚었고 지웠다. 교훈: 선택지를 갈아탄 뒤에는 "이 줄을 빼면 무엇이 빨개지는가"를 다시 확인한다.
3. **로컬에만 있던 확인을 CI 로 옮겼다.** 첫 계획은 제목 확인을 로컬 브라우저 장면에만 두었다. 제목은 응답 HTML 에 있어 `curl` 로 충분하다는 지적(RT-3)으로 CI 스모크에 더했다. 교훈: 시험을 무거운 도구에 넣기 전에 가벼운 도구로 보이는지 따진다.
4. **수정이 기존 시험을 조용히 약하게 만들었다.** `disabled` 를 `aria-disabled` 로 바꾼 뒤에도 "429 대기 중 잠김" 장면은 통과했다. 그런데 이제 속성만 보고 동작은 안 봤다. 리뷰(REVIEW-2)가 짚어 Enter 키 단언을 더했고, 가드를 하나씩 지워 실패하는 것을 확인했다. 교훈: **시험이 통과한다가 아니라 "코드를 망가뜨리면 실패한다"를 확인한다.**
5. **주장과 부수 효과는 돌려서 확인한다.** 리뷰는 `bun.lock` 버전이 어긋나 CI 설치가 실패할 수 있다고 봤지만, 되돌려 돌려 보니 설치는 통과했다(버전 일관성 때문에 고치기는 했다). 반대로 가드를 지운 실험은 브라우저 단계를 돌려 소개용 스크린샷까지 덮어썼고, 원본 코드를 복원해도 산출물은 실험 트리의 것으로 남았다. 교훈: 되돌림 실험 뒤에는 `git status` 의 생성물까지 다시 만든다.

## 이제 혼자 수정하려면

### 어디를 보는가

| 바꾸고 싶은 것 | 위치 | 함께 고칠 것 |
|---|---|---|
| 병합·시간 제한 동작 | `memory-key-value-cache.ts:70-123` | `fake-ports.ts:167`, 계약 시험, 포트 주석, kernel 버전 |
| proxy 가 도는 주소 | `apps/web/src/proxy.ts:24` | `apps/web/test/proxy.test.ts` 의 걸림/안 걸림 표 |
| 페이지 제목 | 각 `page.tsx` 의 `generateMetadata`, `[locale]/layout.tsx` 의 template | `build.yml:207` 의 주소·제목 쌍, `browser.ts:766` `TITLES` |
| 폼의 잠금·거절·글자 수 | `compose-form.tsx`, `use-post-entry.ts:39-50`, `lib/guestbook.ts:68-76` | `ko.json`·`en.json` 둘 다 |
| 머리말 배치·손님 이름 | `app.css:116-147`·`:361`, `name-rule.ts:11` | `browser.ts:739` 장면, `anonymous-name-policy.ts` |

### 확인 명령

- `bun test packages/infra/test/key-value-cache.test.ts apps/web` — 빠른 확인.
- `bun run verify:local` — #55·#57 과 404 는 여기서만 실제 브라우저로 본다. 새 장면은 `fixAfterRejection`(`browser.ts:646`), `focusKept`(`:682`), `noShiftOnSignIn`(`:739`), `addressesAndTitles`(`:776`)다.
- 이 호스트에서는 `.env.dev` 의 `DATABASE_URL_*` 비밀번호가 `PF_DEV_DB_PASSWORD` 와 달라 db 단계가 실패한다. 맞춘 뒤 돌린다.
- `verify:local` 은 `docs/portfolio/screenshots/` 를 덮어쓴다(18-10).

### 지금 볼 것 (커밋·배포 앞뒤)

1. **스크린샷 다시 찍기.** 지금 `manifest.json` 은 가드를 지운 실험 트리의 지문을 담고 있다. 문서(이 해설의 `docs/teaching/` 복사 포함)가 끝난 뒤 `apps/web` 을 빌드하고 `bun run screenshots` 를 돌려 커밋한다.
2. 푸시 뒤 CI `image (web)` 스모크가 통과하는지 본다.
3. 배포 뒤 `bun run live:check` 와, 낭독기로 510자 입력·거절 뒤 이동을 한 번 확인한다.

### 나중에 볼 것

- **S6-11 착수 전**: `signal` 타이머 거두기(25-2), DB 읽기 중단 수단(25-3).
- **robots·sitemap·아이콘 작업 때**: matcher 제외 목록.
- 그 밖의 잔여는 `docs/domains/tech-debt.md` 의 TD-25(더 보기 버튼 초점, `/metrics` 연결, CI 브라우저 잡 등)에 있다.
- "다시 보내기" 가드 장면은 200ms 대기에 기댄다. 느린 환경에서는 가드가 없어도 통과할 수 있다. `expect((await waiting.count()) === 1, ...)` 한 줄을 POST 횟수 단언 앞에 더하면 좁혀진다(돌려 보지 않은 제안).

## 더 학습하면 좋은 개념

- **single-flight / request coalescing** — 동시 요청을 진행 중인 작업 하나로 합치기. Go `x/sync/singleflight` 의 `Forget` 이 여기의 `invalidate` 에 해당한다.
- **`AbortSignal`** — 취소는 "부탁"이다. 듣지 않는 작업은 계속 돈다.
- **`aria-disabled` 와 `disabled`** — 접근성 알림과 실제 차단은 다른 일이다.
- **CLS(누적 레이아웃 이동)** — 늦게 온 내용이 화면을 미는 정도.
- **변이 확인(mutation check)** — 코드를 일부러 망가뜨려 시험이 실패하는지 보기.

## 남은 질문

1. `getOrLoad` 에서 `=== flight` 비교를 지우면 어느 시험이 어떤 순서로 실패하는가?
2. 방명록 첫 페이지에 병합을 연결할 때 키를 `public` 하나로 두면 `isMine` 은 어떻게 되는가?
3. `app/robots.ts` 를 만들었는데 `/robots.txt` 가 404 라면 어디를 먼저 보는가?

---

## 커밋 메시지 (복사해서 바로 사용 가능)

> 기존 컨벤션을 따름 (`git log` 확인: 한국어, `feat:`/`fix:`/`docs:` 접두사, 개조식 본문, `Authorship` 트레일러). 사용자가 직접 쓴 코드가 없고 AI 생성분을 검토만 하므로 `Authorship: G` 다. 커밋 전에 코드를 직접 읽고 고쳤다면 `A` 로 바꾼다.

**① 트랙 A** — `packages/`, `bun.lock`

```
feat: 캐시 포트에 동시 읽기를 합치는 getOrLoad 를 더한다 (S4-8 일부)

- 같은 키의 진행 중 읽기를 하나로 합침, 결과는 저장하지 않음(보존 0초)
- 시간 초과 시 대기자 전원에 TransientError, 원본에는 중단 신호
- invalidate 가 진행 중 키도 잊어 무효화 뒤 옛 읽기 합류를 막음
- 포트 메서드 추가로 kernel 3.1.0, contract.lock·bun.lock 갱신
- 사용처 연결은 S6-11, 합류 횟수는 /metrics 없이 메서드로만 제공
- 검증: 두 구현의 계약 시험 통과, 병합을 끈 변형은 원본 300회 호출

Authorship: G
Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>
```

**② 트랙 B** — `apps/web/`, `modules/identity/`, `scripts/`, `.github/workflows/build.yml`, 다시 찍은 `docs/portfolio/screenshots/*.png`·`manifest.json`

```
fix: 공개 사이트의 404·방명록 폼·머리말·이름 버그 8건을 고친다 (#53~#60)

- 점 든 주소도 언어 처리, 언어 없는 주소는 /ko·/en 으로 넘김 (#53)
- 거절된 칸은 고치면 표시 해제, 500자 초과 안내, aria-disabled 로 초점 유지 (#54·#55·#58)
- 페이지별 탭 제목, 로그인 확인 전후 머리말 위치 고정 (#56·#57)
- 영어 화면의 손님 이름은 Guest- 로 표시(저장값 유지), 사이트 이름 portfolio 통일 (#59·#60)
- CI web 스모크에 제목·CSP 확인, verify:local 에 브라우저 장면 4개 추가
- live:check 는 새 web 이미지 배포 전까지 운영에서 ssr 실패
- 검증: bun test 2196 통과, verify:local 통과, CI 이미지 스모크는 푸시 전이라 미실행

Authorship: G
Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>
```

**③ 문서** — `docs/adr/`, `docs/design/`, `docs/domains/`, `docs/traceability.md`, `docs/deviation-log.md`, `docs/portfolio/screenshots/README.md`, `docs/teaching/`

```
docs: 병합 캐시와 웹 버그 수정에 맞춰 설계 문서와 부채를 갱신한다

- 설계·ADR 에 S4-8 중 병합·시간 제한만 구현한 현행 범위 표시
- matcher, 언어 없는 404, 영어 손님 이름 서술을 코드에 맞춤
- 남은 항목은 TD-25, 범위 조정은 DV-090·091 로 기록
- AC-037 은 페이지 제목·404 화면만 구현(일부)
- 변경 해설 문서 추가
- 검증: check:trace 위반 0

Authorship: G
Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>
```

이슈를 머지 때 자동으로 닫으려면 ② 끝에 `Closes #53, closes #54, …` 줄을 더한다. #60 의 `live:check` 통과는 배포 뒤에야 확인된다.
