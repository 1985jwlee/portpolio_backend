// 로그인·로그아웃 통합 시험(L3) — 실제 Postgres 위에서 영속 결과·같은 tx 묶임·비밀 부재를 본다.
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { AppError, Result, TransientError } from "@pf/kernel";
import { FakeIdGenerator } from "@pf/testkit";
import { HmacOAuthStateCodec } from "../../src/adapter/crypto/oauth-state-codec";
import { Sha256TokenHasher } from "../../src/adapter/crypto/sha256-token-hasher";
import { PgSessionRepository } from "../../src/adapter/postgres/session-repository";
import { PgUserRepository } from "../../src/adapter/postgres/user-repository";
import { AnonymousActor } from "../../src/domain/actor";
import { ActorKey } from "../../src/domain/actor-key";
import { GithubRejectedError } from "../../src/domain/errors";
import { RawSessionToken } from "../../src/domain/raw-session-token";
import { DisplayNamePolicy } from "../../src/service/display-name-policy";
import { ReturnToSanitizer } from "../../src/service/return-to-sanitizer";
import { SessionPolicy } from "../../src/service/session-policy";
import { captureAppError } from "../../src/usecase/capture-app-error";
import {
	CompleteGithubLogin,
	type CompleteGithubLoginInput,
} from "../../src/usecase/command/complete-github-login";
import { Logout } from "../../src/usecase/command/logout";
import { HOUR_MS, sessionOf, T0, tokenHashOf } from "../support/builders";
import {
	FakeGithubClient,
	type FakeGithubOptions,
} from "../support/fake-github-client";
import {
	SequenceTokenGenerator,
	tokenText,
} from "../support/sequence-token-generator";
import { type Harness, SETUP_TIMEOUT_MS, startHarness } from "./login-harness";

const TEST_TIMEOUT_MS = 30_000;
const TRACE = "01900000-0000-7000-8000-0000000000ff";
const STATE = "state-abc";
const VERIFIER = "v".repeat(43);
const SESSION_TOKEN = tokenText("Q");
const TOKEN_SENTINEL = "gho_TOKEN-SENTINEL";

let h: Harness;
const codec = new HmacOAuthStateCodec(new Uint8Array(32).fill(5));
const hasher = new Sha256TokenHasher();
const sessions = () => new PgSessionRepository(h.pool.read);

beforeAll(async () => {
	h = await startHarness();
}, SETUP_TIMEOUT_MS);
afterAll(async () => {
	await h?.close();
});
beforeEach(async () => {
	await h.reset();
	h.clock.set(T0);
	h.audit.afterRecord = null;
});

function login(github: FakeGithubOptions = {}) {
	return new CompleteGithubLogin({
		uow: h.uow,
		codec,
		github: new FakeGithubClient(github),
		users: new PgUserRepository(),
		sessions: sessions(),
		tokens: new SequenceTokenGenerator([SESSION_TOKEN]),
		hasher,
		policy: Result.unwrapOrThrow(SessionPolicy.create(7)),
		displayNames: new DisplayNamePolicy(),
		sanitizer: new ReturnToSanitizer(),
		audit: h.audit,
		ids: new FakeIdGenerator(1000),
		clock: h.clock,
		githubDeadlineMs: 8_000,
		cookieNames: { session: "pf_session", oauth: "pf_oauth" },
	});
}

async function callbackInput(
	over: Partial<CompleteGithubLoginInput> = {},
): Promise<CompleteGithubLoginInput> {
	return {
		code: "the-code",
		state: STATE,
		error: undefined,
		stateCookie: await codec.seal({
			state: STATE,
			verifier: VERIFIER,
			returnTo: "/guestbook",
			exp: Math.floor(T0.getTime() / 1000) + 86_400,
		}),
		traceId: TRACE,
		...over,
	};
}

const count = async (table: string): Promise<number> => {
	const [row] = await h.admin.unsafe(`select count(*)::int as n from ${table}`);
	return row.n;
};
const auditRows = (): Promise<
	{
		action: string;
		outcome: string;
		reason_code: string | null;
		detail: Record<string, unknown>;
	}[]
> =>
	h.admin.unsafe(
		"select action, outcome, reason_code, detail from events.audit_log order by id",
	);

/** 세 표의 모든 열을 JSON 문자열로 모은다 — 비밀 센티널이 어디에도 없는지 부분 문자열로 확인하는 데 쓴다. */
async function everythingStored(): Promise<string> {
	const rows = [
		...(await h.admin.unsafe(
			"select row_to_json(t)::text as j from identity.session t",
		)),
		...(await h.admin.unsafe(
			"select row_to_json(t)::text as j from identity.user_account t",
		)),
		...(await h.admin.unsafe(
			"select row_to_json(t)::text as j from events.audit_log t",
		)),
	];
	return rows.map((r) => r.j).join("\n");
}

describe("GitHub 로그인 — 콜백 분기는 06 §3.2 의 표를 따른다", () => {
	test(
		"성공: 계정·세션·login_succeeded 가 함께 생기고 토큰 센티널은 어느 표에도 없다",
		async () => {
			const out = await login().execute(undefined, await callbackInput());
			expect(out.ok && out.value.kind).toBe("signed_in");
			expect(await count("identity.user_account")).toBe(1);
			expect(await count("identity.session")).toBe(1);
			const rows = await auditRows();
			expect(rows).toHaveLength(1);
			expect(rows[0]).toMatchObject({
				action: "login_succeeded",
				outcome: "success",
			});
			const [row] = await h.admin.unsafe(
				"select s.user_id is not null as linked from identity.session s",
			);
			expect(row.linked).toBe(true);
			const stored = await everythingStored();
			expect(stored).not.toContain(TOKEN_SENTINEL);
			expect(stored).not.toContain(SESSION_TOKEN);
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"state 검증 실패: 사용자·세션 행이 0 이고 login_failed 와 reason 만 남는다",
		async () => {
			const out = await login().execute(
				undefined,
				await callbackInput({ stateCookie: undefined }),
			);
			expect(out.ok).toBe(false);
			expect(await count("identity.user_account")).toBe(0);
			expect(await count("identity.session")).toBe(0);
			expect((await auditRows())[0]).toMatchObject({
				action: "login_failed",
				outcome: "failed",
				reason_code: "state_invalid",
			});
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"사용자 거부: denied 이고 outcome denied 감사가 남는다",
		async () => {
			const out = await login().execute(
				undefined,
				await callbackInput({ error: "access_denied", code: undefined }),
			);
			expect(out.ok && out.value.kind).toBe("denied");
			expect((await auditRows())[0]).toMatchObject({
				outcome: "denied",
				reason_code: "user_denied",
			});
			expect(await count("identity.session")).toBe(0);
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"redirect_uri_mismatch 콜백: audit_log.detail 의 providerError 가 그 값이다",
		async () => {
			const out = await login().execute(
				undefined,
				await callbackInput({
					error: "redirect_uri_mismatch",
					code: undefined,
				}),
			);
			expect(!out.ok && out.error).toBeInstanceOf(GithubRejectedError);
			const [row] = await h.admin.unsafe(
				"select detail->>'providerError' as p, reason_code from events.audit_log",
			);
			expect(row).toEqual({
				p: "redirect_uri_mismatch",
				reason_code: "github_rejected",
			});
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"교환 거절: 사용자·세션 행이 0 이고 providerError 가 감사에 옮겨진다",
		async () => {
			const out = await login({
				exchangeError: new GithubRejectedError({
					details: { providerError: "bad_verification_code" },
				}),
			}).execute(undefined, await callbackInput());
			expect(out.ok).toBe(false);
			expect(await count("identity.user_account")).toBe(0);
			const [row] = await h.admin.unsafe(
				"select detail->>'providerError' as p from events.audit_log",
			);
			expect(row.p).toBe("bad_verification_code");
		},
		TEST_TIMEOUT_MS,
	);
});

describe("GitHub 로그인 — 세션 회전과 같은 tx 묶임", () => {
	async function seedAnonymous() {
		const previous = sessionOf({
			tokenHash: tokenHashOf(9),
			createdAt: T0,
			lastSeenAt: T0,
		});
		const added = await h.uow.run((tx) =>
			captureAppError(() => sessions().add(tx, previous)),
		);
		if (!added.ok) throw added.error;
		return new AnonymousActor({
			actorKey: ActorKey.forSession(previous.id),
			sessionId: previous.id,
		});
	}

	test(
		"로그인하면 이전 익명 세션은 ResolveSession 이 보는 값에서 만료다",
		async () => {
			const ctx = await seedAnonymous();
			h.clock.set(new Date(T0.getTime() + HOUR_MS));
			const out = await login().execute(ctx, await callbackInput());
			expect(out.ok).toBe(true);
			const old = await sessions().findWithUserByTokenHash(tokenHashOf(9));
			expect(old?.session.isExpired(h.clock.now())).toBe(true);
			const fresh = await sessions().findWithUserByTokenHash(
				hasher.hash(Result.unwrapOrThrow(RawSessionToken.from(SESSION_TOKEN))),
			);
			expect(fresh?.session.isExpired(h.clock.now())).toBe(false);
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"감사 직후 장애: 로그인은 사용자·세션 행을 남기지 않고 이전 세션도 만료되지 않는다",
		async () => {
			const ctx = await seedAnonymous();
			h.audit.afterRecord = async () => {
				throw new TransientError({ message: "주입한 장애" });
			};
			const out = await login().execute(ctx, await callbackInput());
			expect(!out.ok && out.error).toBeInstanceOf(AppError);
			expect(await count("identity.user_account")).toBe(0);
			expect(await count("identity.session")).toBe(1);
			expect(await count("events.audit_log")).toBe(0);
			const old = await sessions().findWithUserByTokenHash(tokenHashOf(9));
			expect(old?.session.isExpired(h.clock.now())).toBe(false);
		},
		TEST_TIMEOUT_MS,
	);
});

describe("로그아웃", () => {
	const logout = () =>
		new Logout({
			uow: h.uow,
			sessions: sessions(),
			audit: h.audit,
			cookieName: "pf_session",
		});

	async function seed() {
		const session = sessionOf({ tokenHash: tokenHashOf(1), lastSeenAt: T0 });
		const added = await h.uow.run((tx) =>
			captureAppError(() => sessions().add(tx, session)),
		);
		if (!added.ok) throw added.error;
		return new AnonymousActor({
			actorKey: ActorKey.forSession(session.id),
			sessionId: session.id,
		});
	}
	const expiresAt = async (): Promise<Date> => {
		const [row] = await h.admin.unsafe(
			"select expires_at from identity.session",
		);
		return row.expires_at;
	};

	test(
		"두 번 불러도 같은 결과다 — 세션 행은 남고 expires_at 이 첫 호출의 now 이며 logout 감사는 한 행이다",
		async () => {
			const ctx = await seed();
			h.clock.set(new Date(T0.getTime() + HOUR_MS));
			const first = await logout().execute(ctx, { traceId: TRACE });
			const firstExpires = await expiresAt();
			h.clock.set(new Date(T0.getTime() + 2 * HOUR_MS));
			const second = await logout().execute(ctx, { traceId: TRACE });
			expect(second).toEqual(first);
			expect(await count("identity.session")).toBe(1);
			expect((await expiresAt()).getTime()).toBe(firstExpires.getTime());
			expect(firstExpires.getTime()).toBe(T0.getTime() + HOUR_MS);
			expect((await auditRows())[0]).toMatchObject({
				action: "logout",
				outcome: "success",
			});
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"감사 직후 장애: 세션은 만료되지 않는다",
		async () => {
			const ctx = await seed();
			const before = await expiresAt();
			h.audit.afterRecord = async () => {
				throw new TransientError({ message: "주입한 장애" });
			};
			const out = await logout().execute(ctx, { traceId: TRACE });
			expect(out.ok).toBe(false);
			expect((await expiresAt()).getTime()).toBe(before.getTime());
			expect(await count("events.audit_log")).toBe(0);
		},
		TEST_TIMEOUT_MS,
	);
});
