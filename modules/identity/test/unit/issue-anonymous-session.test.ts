import { describe, expect, test } from "bun:test";
import {
	ConflictError,
	PermanentError,
	Result,
	TransientError,
} from "@pf/kernel";
import { FakeClock, FakeIdGenerator } from "@pf/testkit";
import { Sha256TokenHasher } from "../../src/adapter/crypto/sha256-token-hasher";
import { RawSessionToken } from "../../src/domain/raw-session-token";
import { SessionId } from "../../src/domain/session-id";
import { SessionPolicy } from "../../src/service/session-policy";
import { IssueAnonymousSession } from "../../src/usecase/command/issue-anonymous-session";
import { DAY_MS, sessionOf, T0, tokenHashOf } from "../support/builders";
import { FakeUnitOfWork, fakeTx } from "../support/fake-unit-of-work";
import { InMemorySessionStore } from "../support/in-memory-session-store";
import {
	SequenceTokenGenerator,
	tokenText,
} from "../support/sequence-token-generator";

// 저장소 어디에도 없어야 하는 원문 — 해시(hex)·uuid·ISO 시각에는 나올 수 없는 반복 문자다.
const FIRST = tokenText("Q");
const SECOND = tokenText("Z");

const tokenOf = (text: string): RawSessionToken =>
	Result.unwrapOrThrow(RawSessionToken.from(text));

function setup(tokens: readonly string[] = [FIRST, SECOND]) {
	const store = new InMemorySessionStore();
	const generator = new SequenceTokenGenerator(tokens);
	const hasher = new Sha256TokenHasher();
	const clock = new FakeClock(T0);
	const uow = new FakeUnitOfWork(clock);
	const usecase = new IssueAnonymousSession({
		uow,
		repository: store,
		tokenGenerator: generator,
		tokenHasher: hasher,
		policy: Result.unwrapOrThrow(SessionPolicy.create(7)),
		clock,
		idGenerator: new FakeIdGenerator(),
		cookieName: "pf_session",
	});
	return { store, uow, generator, hasher, usecase };
}

/** FakeIdGenerator 가 낼 n 번째(0부터) id. */
function nthId(n: number): string {
	const ids = new FakeIdGenerator();
	let id = ids.next();
	for (let i = 0; i < n; i++) id = ids.next();
	return id;
}

describe("IssueAnonymousSession — 성공", () => {
	test("쿠키 이름·Max-Age 와 익명 세션을 돌려준다", async () => {
		const { usecase } = setup();
		const result = await usecase.execute();
		if (!result.ok) throw new Error("성공이어야 한다");
		const { session, cookie } = result.value;
		expect(cookie.name).toBe("pf_session");
		expect(cookie.maxAgeSeconds).toBe(7 * 86400);
		expect(cookie.value.reveal()).toBe(FIRST);
		expect(session.isAnonymous()).toBe(true);
		expect(session.id.value).toBe(nthId(0));
		expect(session.createdAt.getTime()).toBe(T0.getTime());
		expect(session.lastSeenAt.getTime()).toBe(T0.getTime());
		expect(session.expiresAt.getTime()).toBe(T0.getTime() + 7 * DAY_MS);
	});

	test("저장된 해시는 쿠키 원문의 해시이고 저장소 어디에도 원문이 없다", async () => {
		const { usecase, store, hasher } = setup();
		const result = await usecase.execute();
		if (!result.ok) throw new Error("성공이어야 한다");
		const { cookie } = result.value;
		const found = await store.findWithUserByTokenHash(
			hasher.hash(cookie.value),
		);
		expect(found?.session.id.equals(result.value.session.id)).toBe(true);
		// L2 근사 — DB 에 원문이 없다는 판정(L3)은 다음 런이다.
		expect(store.serialized()).not.toContain(cookie.value.reveal());
		expect(store.serialized()).toContain(
			Buffer.from(hasher.hash(cookie.value).toBytes()).toString("hex"),
		);
	});
});

describe("IssueAnonymousSession — 저장은 시도마다 트랜잭션 하나", () => {
	test("성공하면 트랜잭션을 한 번 연다", async () => {
		const { usecase, uow } = setup();
		await usecase.execute();
		expect(uow.runs).toBe(1);
	});
});

describe("IssueAnonymousSession — 충돌 재시도는 한 번뿐", () => {
	test("token_hash 가 충돌하면 새 토큰·새 id 로 다시 시도해 성공한다", async () => {
		const { usecase, store, uow, hasher, generator } = setup([FIRST, SECOND]);
		await store.add(
			fakeTx(T0),
			sessionOf({ tokenHash: hasher.hash(tokenOf(FIRST)) }),
		);
		const result = await usecase.execute();
		if (!result.ok) throw new Error("성공이어야 한다");
		expect(result.value.cookie.value.reveal()).toBe(SECOND);
		expect(result.value.session.id.value).toBe(nthId(1));
		expect(generator.calls).toBe(2);
		expect(store.size).toBe(2);
		// 충돌한 tx 는 더 쓸 수 없다 — 재시도는 새 tx 다.
		expect(uow.runs).toBe(2);
	});

	test("id 가 충돌해도 같다 — 새 id 로 성공한다", async () => {
		const { usecase, store, generator } = setup([FIRST, SECOND]);
		await store.add(
			fakeTx(T0),
			sessionOf({ id: SessionId.of(nthId(0)), tokenHash: tokenHashOf(0x11) }),
		);
		const result = await usecase.execute();
		if (!result.ok) throw new Error("성공이어야 한다");
		expect(result.value.session.id.value).toBe(nthId(1));
		expect(generator.calls).toBe(2);
	});

	test("두 번 연속 충돌하면 PermanentError 이고 세 번째 시도는 없다", async () => {
		const { usecase, store, hasher, generator } = setup([FIRST, FIRST, SECOND]);
		await store.add(
			fakeTx(T0),
			sessionOf({ tokenHash: hasher.hash(tokenOf(FIRST)) }),
		);
		const result = await usecase.execute();
		if (result.ok) throw new Error("실패해야 한다");
		expect(result.error).toBeInstanceOf(PermanentError);
		expect(result.error.cause).toBeInstanceOf(ConflictError);
		expect(generator.calls).toBe(2);
		expect(store.size).toBe(1);
	});
});

describe("IssueAnonymousSession — 장애", () => {
	test("TransientError 는 재시도 없이 그대로 Err 로 돌려준다", async () => {
		const { usecase, store, generator } = setup();
		store.failNextWith(new TransientError());
		const result = await usecase.execute();
		if (result.ok) throw new Error("실패해야 한다");
		expect(result.error).toBeInstanceOf(TransientError);
		expect(generator.calls).toBe(1);
	});

	test("AppError 가 아닌 예외는 UoW 가 PermanentError 로 감싸 Err 로 돌려준다 — 삼키지 않고 cause 에 원인을 남긴다", async () => {
		const { usecase, store } = setup();
		const boom = new Error("boom");
		store.failNextWith(boom);
		const result = await usecase.execute();
		if (result.ok) throw new Error("실패해야 한다");
		expect(result.error).toBeInstanceOf(PermanentError);
		expect(result.error.cause).toBe(boom);
	});
});
