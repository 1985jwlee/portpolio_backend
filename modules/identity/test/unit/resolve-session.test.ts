import { describe, expect, test } from "bun:test";
import { Result, TransientError } from "@pf/kernel";
import { FakeClock } from "@pf/testkit";
import { Sha256TokenHasher } from "../../src/adapter/crypto/sha256-token-hasher";
import { RawSessionToken } from "../../src/domain/raw-session-token";
import type { TokenHash } from "../../src/domain/token-hash";
import type { SessionLookup } from "../../src/port/session-lookup";
import { SessionPolicy } from "../../src/service/session-policy";
import { ResolveSession } from "../../src/usecase/query/resolve-session";
import {
	at,
	HOUR_MS,
	sessionOf,
	T0,
	USER_UUID,
	userOf,
} from "../support/builders";
import { fakeTx } from "../support/fake-unit-of-work";
import { InMemorySessionStore } from "../support/in-memory-session-store";
import { tokenText } from "../support/sequence-token-generator";

const TOKEN = tokenText("Q");
const hasher = new Sha256TokenHasher();
const tokenOf = (text: string): RawSessionToken =>
	Result.unwrapOrThrow(RawSessionToken.from(text));

function setup() {
	const store = new InMemorySessionStore();
	// 조회 호출 횟수를 센다 — 형식이 틀린 쿠키는 저장소를 부르지 않는다는 단언에 쓴다.
	const calls = { lookup: 0 };
	const lookup: SessionLookup = {
		findWithUserByTokenHash: (hash: TokenHash) => {
			calls.lookup += 1;
			return store.findWithUserByTokenHash(hash);
		},
	};
	const usecase = new ResolveSession({
		lookup,
		tokenHasher: hasher,
		policy: Result.unwrapOrThrow(SessionPolicy.create(7)),
		clock: new FakeClock(T0),
	});
	/** TOKEN 에 대응하는 세션을 저장한다. */
	const put = (over: Parameters<typeof sessionOf>[0] = {}) =>
		store.add(
			fakeTx(T0),
			sessionOf({ tokenHash: hasher.hash(tokenOf(TOKEN)), ...over }),
		);
	const resolve = (rawToken: unknown) =>
		usecase.execute(undefined, { rawToken });
	return { store, calls, put, resolve };
}

describe("ResolveSession — malformed 는 저장소를 부르지 않는다", () => {
	test.each([
		["짧은 문자열", "short"],
		["42자", "Q".repeat(42)],
		["44자", "Q".repeat(44)],
		["base64url 이 아닌 43자", `${"Q".repeat(42)}+`],
		["number", 5],
		["null", null],
		["undefined", undefined],
		["빈 문자열", ""],
	])("%s → malformed, 조회 0회", async (_name, raw) => {
		const { resolve, calls } = setup();
		const result = await resolve(raw);
		expect(result).toEqual({ ok: true, value: { result: "malformed" } });
		expect(calls.lookup).toBe(0);
	});
});

describe("ResolveSession — miss·expired·orphan·hit", () => {
	test("저장된 세션이 없으면 miss", async () => {
		const { resolve, calls } = setup();
		expect(await resolve(TOKEN)).toEqual({
			ok: true,
			value: { result: "miss" },
		});
		expect(calls.lookup).toBe(1);
	});

	test("expiresAt == now 면 expired — 경계 포함", async () => {
		const { resolve, put } = setup();
		await put({ expiresAt: T0 });
		expect(await resolve(TOKEN)).toEqual({
			ok: true,
			value: { result: "expired" },
		});
	});

	test("expiresAt 이 now 보다 1ms 뒤면 hit", async () => {
		const { resolve, put } = setup();
		await put({ expiresAt: at(1) });
		const result = await resolve(TOKEN);
		expect(result.ok && result.value.result).toBe("hit");
	});

	test("로그인 세션인데 사용자 행이 없으면 orphan — 부재처럼 다룬다", async () => {
		const { resolve, put } = setup();
		await put({ userId: userOf().id });
		expect(await resolve(TOKEN)).toEqual({
			ok: true,
			value: { result: "orphan" },
		});
	});

	test("만료 판정이 orphan 판정보다 앞선다", async () => {
		const { resolve, put } = setup();
		await put({ userId: userOf().id, expiresAt: T0 });
		expect(await resolve(TOKEN)).toEqual({
			ok: true,
			value: { result: "expired" },
		});
	});

	test("익명 세션 hit — user null", async () => {
		const { resolve, put } = setup();
		await put();
		const result = await resolve(TOKEN);
		if (!result.ok || result.value.result !== "hit") {
			throw new Error("hit 이어야 한다");
		}
		expect(result.value.user).toBeNull();
		expect(result.value.session.isAnonymous()).toBe(true);
		expect(result.value.needsTouch).toBe(false);
	});

	test("로그인 세션 hit — 사용자를 함께 돌려준다", async () => {
		const { resolve, put, store } = setup();
		const user = userOf();
		store.seedUser(user);
		await put({ userId: user.id });
		const result = await resolve(TOKEN);
		if (!result.ok || result.value.result !== "hit") {
			throw new Error("hit 이어야 한다");
		}
		expect(result.value.user?.id.value).toBe(USER_UUID);
		expect(result.value.session.userId?.value).toBe(USER_UUID);
	});
});

describe("ResolveSession — needsTouch 1시간 경계", () => {
	const needsTouchFor = async (lastSeenAt: Date) => {
		const { resolve, put } = setup();
		await put({ lastSeenAt });
		const result = await resolve(TOKEN);
		if (!result.ok || result.value.result !== "hit") {
			throw new Error("hit 이어야 한다");
		}
		return result.value.needsTouch;
	};

	test("정확히 1시간 전이면 true", async () => {
		expect(await needsTouchFor(at(-HOUR_MS))).toBe(true);
	});

	test("1시간에서 1ms 모자라면 false — 1시간 미만엔 갱신하지 않는다", async () => {
		expect(await needsTouchFor(at(-HOUR_MS + 1))).toBe(false);
	});
});

describe("ResolveSession — 읽기 전용·장애", () => {
	test("조회해도 저장소의 세션 값이 바뀌지 않는다 — 갱신은 TouchSession 몫", async () => {
		const { resolve, put, store } = setup();
		await put({ lastSeenAt: at(-2 * HOUR_MS) });
		const before = store.serialized();
		await resolve(TOKEN);
		expect(store.serialized()).toBe(before);
	});

	test("TransientError 는 Err 로 돌려준다", async () => {
		const { resolve, store } = setup();
		store.failNextWith(new TransientError());
		const result = await resolve(TOKEN);
		if (result.ok) throw new Error("실패해야 한다");
		expect(result.error).toBeInstanceOf(TransientError);
	});
});
