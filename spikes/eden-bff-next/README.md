# eden-bff-next — 브라우저 커스텀 훅이 `fetch` 를 직접 쓰지 않고 Next BFF 를 거쳐 Elysia 와 통신하는가

[ADR-055](../../docs/adr/ADR-055-bff-eden-treaty.md) 의 근거다. 환경은 [ENV.md](ENV.md).

## 재현

```sh
bun install --frozen-lockfile
bun run build
bun run verify   # results/verify.txt
```

포트 4100(web)·4101(api)을 쓴다.

## 구성

| 파일 | 역할 |
|---|---|
| `api/app.ts` | Elysia api. 핸들러는 값을 반환한다 |
| `web/lib/api.ts` | 브라우저의 Eden 클라이언트(같은 출처, 타입은 api 에서 type-only) |
| `web/hooks/use-me.ts` | 커스텀 훅. 함수 호출만 한다 |
| `web/app/api/[...path]/route.ts` | BFF. 경로를 가리지 않는 전달자 하나 |
| `web/app/page.tsx` | 서버 컴포넌트가 Eden 으로 api 를 직접 부르는 예 |

## 결과

- 조회·본문 있는 쓰기·본문 없는 쓰기·`429`·쿠키 발급과 삭제가 훅의 함수 호출만으로 동작했다. 브라우저의 api 호출은 전부 web 출처였다([results/verify.txt](results/verify.txt)).
- 훅·컴포넌트·클라이언트 파일에 `fetch(` 는 0건이다. Eden 이 내부에서 `fetch` 를 쓰고, BFF 전달자에는 `fetch` 가 한 번 있다(엔드포인트가 늘어도 그대로다).
- 상류 api 를 끄면 BFF 가 `503 unavailable` 을 내고, 열려 있던 화면은 마지막 값을 유지하며, 새로 연 화면은 비로그인 상태가 된다.
- 서버 컴포넌트가 읽은 날짜는 문자열이고, `429` 의 `Retry-After`·`RateLimit-*` 가 BFF 를 거쳐 온다.
- [results/before-fix.txt](results/before-fix.txt) 는 리뷰 지적을 고치기 전(`elysia` 1.4.30)에 같은 검사가 실패한 기록이다.
- 타입: `@ts-expect-error` 세 줄이 있는 채로 `next build` 통과. "없는 경로" 지시를 지우면 빌드가 실패한다([results/negative.txt](results/negative.txt)).
- 함수 호출이지만 예외를 던지지 않는다. 결과는 `{ data, error, status }` 이고, `Idempotency-Key` 같은 헤더는 호출자가 넘긴다.

## 보지 않은 것

- 실제 `apps/api`·`apps/web`. 이 앱은 계약 모양을 흉내 낸 것이다. 워크스페이스 경계를 넘는 타입 가져오기는 [eden-bff-types](../eden-bff-types/README.md) 에서 `tsc` 로만 봤고 `next build` 로는 보지 않았다.
- nginx, `standalone` 출력, 컨테이너의 Bun 1.4.4.
- OAuth `302` 의 브라우저 왕복. api 호출 마감(timeout)은 전달자에 없다.
- 지연·번들 크기.
