// 판정은 `typecheck` 가 한다 — api 처리기가 `Response` 를 돌려주면 아래 필드 접근이 컴파일되지 않는다.
import { expect, test } from "bun:test";
import type { ApiClient } from "../src/lib/api.ts";

async function typeContract(api: ApiClient) {
	const me = (await api.me.get()).data;
	const profile = (await api.me.profile.put({ displayName: "a" })).data;
	const fields: [string | undefined, boolean | undefined, string | undefined] =
		[me?.displayName, me?.writeLocked, profile?.me.displayName];
	const page = (await api.entries.get({ query: { limit: 10 } })).data;
	const written = (await api.entries.post({ body: "a", displayName: "bb" }))
		.data;
	const entries: [
		string | null | undefined,
		string | undefined,
		string | undefined,
	] = [page?.nextCursor, written?.entry.id, me?.writeLockReason];
	// @ts-expect-error 값이 `Response` 가 아니므로 `headers` 가 없다.
	written?.headers;
	// @ts-expect-error 값이 `Response` 가 아니므로 `headers` 가 없다.
	me?.headers;
	return [fields, entries];
}

test("api 의 응답 타입이 클라이언트까지 온다", () => {
	expect(typeof typeContract).toBe("function");
});
