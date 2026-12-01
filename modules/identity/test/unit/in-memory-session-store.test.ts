import { describe, expect, test } from "bun:test";
import { TransientError } from "@pf/kernel";
import { FakeClock } from "@pf/testkit";
import { sessionOf, T0, tokenHashOf } from "../support/builders";
import { FakeUnitOfWork, fakeTx } from "../support/fake-unit-of-work";
import { InMemorySessionStore } from "../support/in-memory-session-store";
import { sessionStoreContract } from "../support/session-store-contract";

// 이번 런은 가짜에만 계약을 돈다. 운영 구현(PgSessionRepository)이 같은 스위트를 L3 로 돈다.
sessionStoreContract(
	"InMemorySessionStore",
	() => {
		const store = new InMemorySessionStore();
		return {
			repository: store,
			lookup: store,
			seedUser: (u) => store.seedUser(u),
			uow: new FakeUnitOfWork(new FakeClock(T0)),
		};
	},
	// 메모리에는 FK 가 없다 — 사용자 행이 없는 user_id 를 그대로 받는다(orphan).
	{ userForeignKey: false },
);

describe("InMemorySessionStore — 장애 주입", () => {
	test("failNextWith 는 다음 호출 한 번만 던지고 그 뒤는 정상이다", async () => {
		const store = new InMemorySessionStore();
		store.failNextWith(new TransientError());
		await expect(store.add(fakeTx(T0), sessionOf())).rejects.toBeInstanceOf(
			TransientError,
		);
		await store.add(fakeTx(T0), sessionOf());
		expect(store.size).toBe(1);
	});

	test("serialized 에 해시가 hex 로 들어간다", async () => {
		const store = new InMemorySessionStore();
		await store.add(fakeTx(T0), sessionOf({ tokenHash: tokenHashOf(0xab) }));
		expect(store.serialized()).toContain("ab".repeat(32));
	});
});
