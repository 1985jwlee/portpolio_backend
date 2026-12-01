import { describe, expect, test } from "bun:test";
import { Result, TransientError } from "@pf/kernel";
import { FakeClock } from "@pf/testkit";
import { SessionPolicy } from "../../src/service/session-policy";
import { TouchSession } from "../../src/usecase/command/touch-session";
import {
	at,
	DAY_MS,
	HOUR_MS,
	sessionOf,
	T0,
	tokenHashOf,
} from "../support/builders";
import { FakeUnitOfWork, fakeTx } from "../support/fake-unit-of-work";
import { InMemorySessionStore } from "../support/in-memory-session-store";

function setup() {
	const store = new InMemorySessionStore();
	const clock = new FakeClock(T0);
	const uow = new FakeUnitOfWork(clock);
	const usecase = new TouchSession({
		uow,
		repository: store,
		policy: Result.unwrapOrThrow(SessionPolicy.create(7)),
		clock,
	});
	const session = (over: Parameters<typeof sessionOf>[0] = {}) =>
		sessionOf({ tokenHash: tokenHashOf(1), ...over });
	const reload = async () => {
		const found = await store.findWithUserByTokenHash(tokenHashOf(1));
		if (found === null) throw new Error("세션이 있어야 한다");
		return found.session;
	};
	return { store, uow, usecase, session, reload };
}

describe("TouchSession", () => {
	test("마지막 사용 후 1시간이 지났으면 갱신하고 true — 만료는 now + ttl 이다", async () => {
		const { store, usecase, session, reload } = setup();
		const s = session({ lastSeenAt: at(-HOUR_MS) });
		await store.add(fakeTx(T0), s);
		const result = await usecase.execute(undefined, { sessionId: s.id });
		expect(result).toEqual({ ok: true, value: true });
		const after = await reload();
		expect(after.lastSeenAt.getTime()).toBe(T0.getTime());
		expect(after.expiresAt.getTime()).toBe(T0.getTime() + 7 * DAY_MS);
	});

	test("1시간에서 1ms 모자라면 false 이고 값이 그대로다", async () => {
		const { store, usecase, session, reload } = setup();
		const s = session({ lastSeenAt: at(-HOUR_MS + 1) });
		await store.add(fakeTx(T0), s);
		const result = await usecase.execute(undefined, { sessionId: s.id });
		expect(result).toEqual({ ok: true, value: false });
		expect((await reload()).lastSeenAt.getTime()).toBe(
			at(-HOUR_MS + 1).getTime(),
		);
	});

	test("이미 만료된 세션(expiresAt == now)은 살리지 않는다", async () => {
		const { store, usecase, session, reload } = setup();
		const s = session({ lastSeenAt: at(-2 * HOUR_MS), expiresAt: T0 });
		await store.add(fakeTx(T0), s);
		const result = await usecase.execute(undefined, { sessionId: s.id });
		expect(result).toEqual({ ok: true, value: false });
		expect((await reload()).expiresAt.getTime()).toBe(T0.getTime());
	});

	test("없는 세션은 오류가 아니라 false", async () => {
		const { usecase, session } = setup();
		const result = await usecase.execute(undefined, {
			sessionId: session().id,
		});
		expect(result).toEqual({ ok: true, value: false });
	});

	test("갱신 한 번은 트랜잭션 하나를 연다", async () => {
		const { store, uow, usecase, session } = setup();
		const s = session({ lastSeenAt: at(-HOUR_MS) });
		await store.add(fakeTx(T0), s);
		await usecase.execute(undefined, { sessionId: s.id });
		expect(uow.runs).toBe(1);
	});

	test("TransientError 는 Err 로 돌려준다", async () => {
		const { store, usecase, session } = setup();
		store.failNextWith(new TransientError());
		const result = await usecase.execute(undefined, {
			sessionId: session().id,
		});
		if (result.ok) throw new Error("실패해야 한다");
		expect(result.error).toBeInstanceOf(TransientError);
	});
});
