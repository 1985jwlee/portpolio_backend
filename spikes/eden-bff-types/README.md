# eden-bff-types — Eden Treaty 를 BFF 호출에 쓸 때의 타입·런타임 동작

[ADR-055](../../docs/adr/ADR-055-bff-eden-treaty.md) 의 근거다. 환경은 [ENV.md](ENV.md).

## 재현

```sh
bun install --frozen-lockfile
bunx tsc -p tsconfig.json   # results/types.txt — 오류 2건이 정상이다(아래)
bun rt.ts                   # results/runtime.txt
```

`client.ts` 는 추론된 `data` 타입을 보려고 일부러 `null` 에 대입하고(오류 1), 잘못된 본문 타입을 넘긴다(오류 2). 그래서 `tsc` 종료 코드 1 이 기대 결과다.

## 타입 추론 (`app.ts`, `client.ts`)

| 핸들러 모양 | `data` 타입 |
|---|---|
| `new Response(JSON.stringify(...))` 반환 | `Response` — 본문 타입을 잃는다 |
| 값을 그대로 반환 | 반환값의 타입 |
| `t.Object` 본문 + 값 반환 | 타입이 잡히고, 틀린 본문 타입은 컴파일 오류 |
| `response` 스키마 + `Response` 반환 | 스키마의 타입. `Response` 본문이 스키마와 맞는지는 검사되지 않는다 |

## 런타임 동작 (`rt.ts`)

| 항목 | 관찰 |
|---|---|
| ISO 날짜 문자열 | 기본값에서 `Date` 객체로 바뀐다. `parseDate: false` 면 문자열 그대로다 |
| `302` + `fetch: { redirect: "manual" }` | 따라가지 않고 `status`·`location`·`Set-Cookie` 여러 줄을 그대로 읽는다 |
| 요청 헤더 `cookie`·`origin`·`x-request-id` | 넘긴 값 그대로 상류에 닿는다 |
| 본문 있는 요청의 `content-type` | Eden 이 `application/json` 을 붙인다. 호출자가 넘기면 그 값이 우선한다 |
| `429` | `error.value` 에 본문, `response.headers` 에 `retry-after`, `data` 는 `null` |
| 상류 연결 실패 | 예외를 던지지 않고 `status: 503`, `error.value` 는 `TypeError` — 상류의 진짜 `503` 과 `error.value` 로 구분해야 한다 |

## 저장소 타입 검사와의 결합 (스크립트 밖, 손으로 확인)

`apps/web/src` 에 api 앱 타입을 가져오는 임시 파일을 두고 확인한 뒤 되돌렸다. 저장소에는 남아 있지 않다.

이 확인은 `elysia` 1.4.30 으로 했고 1.4.34 로 다시 하지 않았다.

| 방법 | 결과 |
|---|---|
| `import type ... from "../../api/src/compose/routes.ts"` | `bunx tsc -b apps/web --noEmit` 에서 `TS6307` 4건. `--composite false` 면 통과 |
| `apps/api` 에 `"exports": { "./app": "./src/compose/routes.ts" }`, `apps/web` devDependencies 에 `@pf/api` 를 넣고 `import type ... from "@pf/api/app"` | 루트 `bunx tsc -b --noEmit` 통과. 일부러 틀린 대입을 넣으면 전체 라우트 타입이 든 `TS2322` 가 난다 |

## 보지 않은 것

- 컨테이너(Bun 1.4.4)와 `next build` 안에서의 동작.
- 지연·메모리. 수치는 재지 않았다.
