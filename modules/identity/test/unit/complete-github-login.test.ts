// GitHub 로그인 완료 시험(L2) — 06 §3.2 분기 표 전부를 결과·감사·외부 호출 여부로 본다. 영속·롤백은 L3(integration/login.test.ts)가 본다.
import { describe, expect, test } from "bun:test";
import type { TxContext, UnitOfWork } from "@pf/db";
import {
	type AppError,
	GithubUpstreamError,
	Result as KResult,
	type Result,
	TransientError,
} from "@pf/kernel";
import { FakeClock, FakeIdGenerator } from "@pf/testkit";
import { HmacOAuthStateCodec } from "../../src/adapter/crypto/oauth-state-codec";
import { Sha256TokenHasher } from "../../src/adapter/crypto/sha256-token-hasher";
import { AnonymousActor } from "../../src/domain/actor";
import { ActorKey } from "../../src/domain/actor-key";
import {
	GithubRejectedError,
	GithubUnavailableError,
	OAuthStateExpiredError,
	OAuthStateInvalidError,
} from "../../src/domain/errors";
import { RawSessionToken } from "../../src/domain/raw-session-token";
import { SessionId } from "../../src/domain/session-id";
import type { OAuthStatePayload } from "../../src/port/oauth-state-codec";
import { DisplayNamePolicy } from "../../src/service/display-name-policy";
import { ReturnToSanitizer } from "../../src/service/return-to-sanitizer";
import { SessionPolicy } from "../../src/service/session-policy";
import {
	CompleteGithubLogin,
	type CompleteGithubLoginInput,
	type LoginResult,
} from "../../src/usecase/command/complete-github-login";
import { sessionOf, T0, tokenHashOf } from "../support/builders";
import {
	FakeGithubClient,
	type FakeGithubOptions,
} from "../support/fake-github-client";
import { FakeUnitOfWork } from "../support/fake-unit-of-work";
import { InMemorySessionStore } from "../support/in-memory-session-store";
import { InMemoryUserRepository } from "../support/in-memory-user-repository";
import { RecordingAuditWriter } from "../support/recording-audit-writer";
import {
	SequenceTokenGenerator,
	tokenText,
} from "../support/sequence-token-generator";

const STATE = "state-abc";
const VERIFIER = "v".repeat(43);
const TRACE = "01900000-0000-7000-8000-0000000000ff";
const SESSION_TOKEN = tokenText("Q");
const TOKEN_SENTINEL = "gho_TOKEN-SENTINEL";
const EXP = Math.floor(T0.getTime() / 1000) + 600;

/** tx 가 열려 있는 동안을 세는 UoW — 외부 호출 중에 tx 가 없음을 단언하는 데 쓴다. */
class TrackingUow implements UnitOfWork {
	open = 0;
	readonly #inner: FakeUnitOfWork;
	constructor(clock: FakeClock) {
		this.#inner = new FakeUnitOfWork(clock);
	}
	get runs(): number {
		return this.#inner.runs;
	}
	async run<T, E extends AppError>(
		fn: (tx: TxContext) => Promise<Result<T, E>>,
	) {
		this.open += 1;
		try {
			return await this.#inner.run(fn);
		} finally {
			this.open -= 1;
		}
	}
}

function setup(github: FakeGithubOptions = {}, githubDeadlineMs = 8_000) {
	const clock = new FakeClock(T0);
	const uow = new TrackingUow(clock);
	const codec = new HmacOAuthStateCodec(new Uint8Array(32).fill(5));
	const users = new InMemoryUserRepository();
	const store = new InMemorySessionStore();
	const audit = new RecordingAuditWriter();
	const openAtExternalCall: number[] = [];
	const githubClient = new FakeGithubClient({
		...github,
		onCall: () => openAtExternalCall.push(uow.open),
	});
	const usecase = new CompleteGithubLogin({
		uow,
		codec,
		github: githubClient,
		users,
		sessions: store,
		tokens: new SequenceTokenGenerator([SESSION_TOKEN]),
		hasher: new Sha256TokenHasher(),
		policy: KResult.unwrapOrThrow(SessionPolicy.create(7)),
		displayNames: new DisplayNamePolicy(),
		sanitizer: new ReturnToSanitizer(),
		audit,
		ids: new FakeIdGenerator(),
		clock,
		githubDeadlineMs,
		cookieNames: { session: "pf_session", oauth: "pf_oauth" },
	});
	const seal = (over: Partial<OAuthStatePayload> = {}) =>
		codec.seal({
			state: STATE,
			verifier: VERIFIER,
			returnTo: "/guestbook",
			exp: EXP,
			...over,
		});
	const input = async (
		over: Partial<CompleteGithubLoginInput> = {},
	): Promise<CompleteGithubLoginInput> => ({
		code: "the-code",
		state: STATE,
		error: undefined,
		stateCookie: await seal(),
		traceId: TRACE,
		...over,
	});
	return {
		usecase,
		clock,
		uow,
		codec,
		users,
		store,
		audit,
		githubClient,
		openAtExternalCall,
		seal,
		input,
	};
}

const expectErr = <T>(result: Result<T, AppError>): AppError => {
	if (result.ok) throw new Error("오류여야 한다");
	return result.error;
};
const expectOk = (result: Result<LoginResult, AppError>): LoginResult => {
	if (!result.ok) throw result.error;
	return result.value;
};

describe("CompleteGithubLogin — 성공", () => {
	test("계정·세션을 만들고 새 세션 쿠키와 정화된 돌아갈 경로를 돌려준다", async () => {
		const s = setup();
		const out = expectOk(await s.usecase.execute(undefined, await s.input()));
		expect(out).toEqual({
			kind: "signed_in",
			redirectTo: "/guestbook",
			sessionCookie: {
				name: "pf_session",
				value: SESSION_TOKEN,
				maxAgeSeconds: 7 * 24 * 3600,
			},
			clearOauthCookie: { name: "pf_oauth", value: "", maxAgeSeconds: 0 },
		});
		expect(s.users.size).toBe(1);
		expect(s.users.all()[0]?.displayName.value).toBe("octocat");
		const found = await s.store.findWithUserByTokenHash(
			new Sha256TokenHasher().hash(
				KResult.unwrapOrThrow(RawSessionToken.from(SESSION_TOKEN)),
			),
		);
		expect(found?.session.userId?.value).toBe(s.users.all()[0]?.id.value);
		expect(s.githubClient.exchangeCalls[0]).toEqual({
			code: "the-code",
			verifier: VERIFIER,
		});
	});

	test("감사에는 login_succeeded 한 건만 — 행위자는 user, 비밀·토큰이 없다", async () => {
		const s = setup();
		await s.usecase.execute(undefined, await s.input());
		expect(s.audit.entries).toHaveLength(1);
		const entry = s.audit.entries[0];
		expect(entry).toMatchObject({
			category: "auth",
			action: "login_succeeded",
			actorRole: "user",
			outcome: "success",
			traceId: TRACE,
			detail: {},
		});
		expect(entry?.actorKey).toBe(
			ActorKey.forUser(s.users.all()[0]?.id as never).value,
		);
		expect(JSON.stringify(s.audit.entries)).not.toContain(TOKEN_SENTINEL);
	});

	test("외부 호출(교환·프로필)은 열린 tx 가 없을 때 한다", async () => {
		const s = setup();
		await s.usecase.execute(undefined, await s.input());
		expect(s.openAtExternalCall).toEqual([0, 0]);
	});

	test("이전 익명 세션은 같은 로그인에서 즉시 만료된다", async () => {
		const s = setup();
		const previous = sessionOf({ tokenHash: tokenHashOf(9) });
		await s.store.add({} as TxContext, previous);
		const ctx = new AnonymousActor({
			actorKey: ActorKey.forSession(previous.id),
			sessionId: previous.id,
		});
		await s.usecase.execute(ctx, await s.input());
		const after = await s.store.findWithUserByTokenHash(tokenHashOf(9));
		expect(after?.session.isExpired(T0)).toBe(true);
	});

	test("봉인값의 returnTo 가 위험해도 다시 정화해 / 로 보낸다", async () => {
		const s = setup();
		const out = expectOk(
			await s.usecase.execute(
				undefined,
				await s.input({
					stateCookie: await s.seal({ returnTo: "//evil.com" }),
				}),
			),
		);
		expect(out.kind === "signed_in" && out.redirectTo).toBe("/");
	});

	test("점 세그먼트로 다른 출처가 되는 returnTo 도 / 로 보낸다", async () => {
		const s = setup();
		const out = expectOk(
			await s.usecase.execute(
				undefined,
				await s.input({
					stateCookie: await s.seal({ returnTo: "/.//evil.com" }),
				}),
			),
		);
		expect(out.kind === "signed_in" && out.redirectTo).toBe("/");
	});

	test("같은 GitHub 계정으로 다시 로그인하면 계정은 하나다", async () => {
		const s = setup();
		await s.usecase.execute(undefined, await s.input());
		await s.usecase.execute(undefined, await s.input());
		expect(s.users.size).toBe(1);
	});
});

describe("CompleteGithubLogin — GitHub 가 error 를 돌려준 콜백", () => {
	test("access_denied 는 오류가 아니라 denied 이고 loginError 가 붙은 경로로 보낸다", async () => {
		const s = setup();
		const out = expectOk(
			await s.usecase.execute(
				undefined,
				await s.input({ error: "access_denied", code: undefined }),
			),
		);
		expect(out).toEqual({
			kind: "denied",
			redirectTo: "/guestbook?loginError=user_denied",
			clearOauthCookie: { name: "pf_oauth", value: "", maxAgeSeconds: 0 },
		});
		expect(s.audit.entries).toHaveLength(1);
		expect(s.audit.entries[0]).toMatchObject({
			action: "login_failed",
			actorRole: "anonymous",
			outcome: "denied",
			reasonCode: "user_denied",
			detail: { providerError: "access_denied" },
		});
		expect(s.githubClient.exchangeCalls).toHaveLength(0);
		expect(s.users.size).toBe(0);
	});

	test("access_denied 인데 쿠키가 없으면 / 로 돌려보낸다", async () => {
		const s = setup();
		const out = expectOk(
			await s.usecase.execute(
				undefined,
				await s.input({
					error: "access_denied",
					stateCookie: undefined,
					code: undefined,
				}),
			),
		);
		expect(out.kind === "denied" && out.redirectTo).toBe(
			"/?loginError=user_denied",
		);
	});

	test.each(["/.//evil.com", "/%2e//evil.com", "/..//evil.com"])(
		"위험한 returnTo %p 는 denied 에서도 / 로 떨어진다",
		async (returnTo) => {
			const s = setup();
			const out = expectOk(
				await s.usecase.execute(
					undefined,
					await s.input({
						error: "access_denied",
						stateCookie: await s.seal({ returnTo }),
					}),
				),
			);
			expect(out.kind === "denied" && out.redirectTo).toBe(
				"/?loginError=user_denied",
			);
		},
	);

	test("returnTo 에 이미 쿼리·해시가 있어도 loginError 를 붙인 상대 경로만 낸다", async () => {
		const s = setup();
		const out = expectOk(
			await s.usecase.execute(
				undefined,
				await s.input({
					error: "access_denied",
					stateCookie: await s.seal({ returnTo: "/a?x=1#h" }),
				}),
			),
		);
		expect(out.kind === "denied" && out.redirectTo).toBe(
			"/a?x=1&loginError=user_denied#h",
		);
	});

	test("redirect_uri_mismatch 는 거부로 접지 않고 github_rejected 오류와 감사로 남긴다", async () => {
		const s = setup();
		const error = expectErr(
			await s.usecase.execute(
				undefined,
				await s.input({ error: "redirect_uri_mismatch", code: undefined }),
			),
		);
		expect(error).toBeInstanceOf(GithubRejectedError);
		expect(error.details).toEqual({ providerError: "redirect_uri_mismatch" });
		expect(s.audit.entries[0]).toMatchObject({
			outcome: "failed",
			reasonCode: "github_rejected",
			detail: { providerError: "redirect_uri_mismatch" },
		});
		expect(s.githubClient.exchangeCalls).toHaveLength(0);
	});

	test("목록 밖의 error 값은 other 로 남고 원문은 감사·오류 어디에도 없다", async () => {
		const s = setup();
		const raw = "<script>alert('x')</script>";
		const error = expectErr(
			await s.usecase.execute(
				undefined,
				await s.input({ error: raw, code: undefined }),
			),
		);
		expect(s.audit.entries[0]?.detail).toEqual({ providerError: "other" });
		expect(JSON.stringify(s.audit.entries)).not.toContain("script");
		expect(JSON.stringify(error.details)).not.toContain("script");
	});
});

describe("CompleteGithubLogin — state 검증 실패는 외부 호출 없이 끝난다", () => {
	const reasonOf = (s: ReturnType<typeof setup>) =>
		s.audit.entries[0]?.reasonCode;

	test.each([
		["쿠키 없음", { stateCookie: undefined }],
		["쿠키 변조", { stateCookie: "x.y" }],
		["state 불일치", { state: "other" }],
		["state 없음", { state: undefined }],
	])("%s → oauth_state_invalid", async (_name, over) => {
		const s = setup();
		const error = expectErr(
			await s.usecase.execute(undefined, await s.input(over)),
		);
		expect(error).toBeInstanceOf(OAuthStateInvalidError);
		expect(reasonOf(s)).toBe("state_invalid");
		expect(s.audit.entries[0]).toMatchObject({ outcome: "failed", detail: {} });
		expect(s.githubClient.exchangeCalls).toHaveLength(0);
		expect(s.users.size).toBe(0);
		expect(s.store.size).toBe(0);
	});

	test("만료된 쿠키 → oauth_state_expired", async () => {
		const s = setup();
		const input = await s.input();
		s.clock.set(new Date(T0.getTime() + 601_000));
		const error = expectErr(await s.usecase.execute(undefined, input));
		expect(error).toBeInstanceOf(OAuthStateExpiredError);
		expect(reasonOf(s)).toBe("state_expired");
	});

	test("code 가 없으면 oauth_state_invalid", async () => {
		const s = setup();
		const error = expectErr(
			await s.usecase.execute(undefined, await s.input({ code: undefined })),
		);
		expect(error).toBeInstanceOf(OAuthStateInvalidError);
		expect(reasonOf(s)).toBe("state_invalid");
		expect(s.githubClient.exchangeCalls).toHaveLength(0);
	});
});

describe("CompleteGithubLogin — GitHub 호출 실패", () => {
	test("교환 거절은 github_rejected 이고 providerError 가 감사로 옮겨진다", async () => {
		const s = setup({
			exchangeError: new GithubRejectedError({
				details: { providerError: "bad_verification_code" },
			}),
		});
		const error = expectErr(
			await s.usecase.execute(undefined, await s.input()),
		);
		expect(error).toBeInstanceOf(GithubRejectedError);
		expect(s.audit.entries).toHaveLength(1);
		expect(s.audit.entries[0]).toMatchObject({
			outcome: "failed",
			reasonCode: "github_rejected",
			detail: { providerError: "bad_verification_code" },
		});
		expect(s.users.size).toBe(0);
		expect(s.store.size).toBe(0);
	});

	test("교환 장애는 github_unavailable", async () => {
		const s = setup({ exchangeError: new GithubUnavailableError() });
		const error = expectErr(
			await s.usecase.execute(undefined, await s.input()),
		);
		expect(error).toBeInstanceOf(GithubUpstreamError);
		expect(s.audit.entries[0]).toMatchObject({
			reasonCode: "github_unavailable",
		});
		expect(s.audit.entries[0]?.detail).toEqual({ deadlineExceeded: false });
		expect(s.githubClient.profileCalls).toBe(0);
	});

	test("프로필 장애는 github_unavailable 이고 사용자·세션이 없다", async () => {
		const s = setup({ profileError: new GithubUnavailableError() });
		const error = expectErr(
			await s.usecase.execute(undefined, await s.input()),
		);
		expect(error).toBeInstanceOf(GithubUnavailableError);
		expect(s.audit.entries[0]?.reasonCode).toBe("github_unavailable");
		expect(s.audit.entries[0]?.detail).toEqual({ deadlineExceeded: false });
		expect(s.users.size).toBe(0);
		expect(s.store.size).toBe(0);
	});

	test("두 호출은 같은 마감 신호를 나눠 쓰고 호출 시점에는 중단되지 않았다", async () => {
		const s = setup();
		const aborted: boolean[] = [];
		const original = s.githubClient.exchange.bind(s.githubClient);
		s.githubClient.exchange = (code, verifier, signal) => {
			aborted.push(signal.aborted);
			return original(code, verifier, signal);
		};
		await s.usecase.execute(undefined, await s.input());
		expect(s.githubClient.signals).toHaveLength(2);
		expect(s.githubClient.signals[0]).toBe(s.githubClient.signals[1]);
		expect(aborted).toEqual([false]);
	});

	test("마감이 지나면 github_unavailable 이고 deadlineExceeded 가 참이며 쓰기는 없다", async () => {
		const s = setup({ hangUntilAbort: "fetchProfile" }, 30);
		const error = expectErr(
			await s.usecase.execute(undefined, await s.input()),
		);
		expect(error).toBeInstanceOf(GithubUnavailableError);
		expect(s.audit.entries).toHaveLength(1);
		expect(s.audit.entries[0]).toMatchObject({
			reasonCode: "github_unavailable",
		});
		expect(s.audit.entries[0]?.detail).toEqual({ deadlineExceeded: true });
		expect(s.users.size).toBe(0);
		expect(s.store.size).toBe(0);
	}, 2000);
});

describe("CompleteGithubLogin — 실패 감사의 행위자·장애", () => {
	test("익명 세션이 있으면 그 세션 키를 싣고, 없으면 생략한다", async () => {
		const withCtx = setup();
		const id = SessionId.of("01900000-0000-7000-8000-000000000001");
		const ctx = new AnonymousActor({
			actorKey: ActorKey.forSession(id),
			sessionId: id,
		});
		await withCtx.usecase.execute(
			ctx,
			await withCtx.input({ stateCookie: undefined }),
		);
		expect(withCtx.audit.entries[0]?.actorKey).toBe(`session:${id.value}`);

		const without = setup();
		await without.usecase.execute(
			undefined,
			await without.input({ stateCookie: undefined }),
		);
		expect(without.audit.entries[0]).not.toHaveProperty("actorKey");
	});

	test("실패 감사 tx 자체가 실패하면 그 오류를 돌려준다", async () => {
		const s = setup();
		s.audit.failNextWith(new TransientError({ message: "감사 장애" }));
		const error = expectErr(
			await s.usecase.execute(
				undefined,
				await s.input({ stateCookie: undefined }),
			),
		);
		expect(error).toBeInstanceOf(TransientError);
	});

	test("성공 tx 의 감사가 실패하면 오류를 돌려주고 쿠키는 나가지 않는다", async () => {
		const s = setup();
		s.audit.failNextWith(new TransientError({ message: "감사 장애" }));
		const result = await s.usecase.execute(undefined, await s.input());
		expect(expectErr(result)).toBeInstanceOf(TransientError);
	});
});
