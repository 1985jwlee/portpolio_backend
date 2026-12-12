// GitHub 로그인 완료(S2-3) — 콜백을 검증하고 계정을 만들거나 갱신해 로그인 세션을 발급한다.
// 순서는 06 §3.2·F10 §9 다. 외부 호출(GitHub)은 트랜잭션 밖에서 하고, 계정·세션·감사는 한 트랜잭션으로 묶는다.
import type { TxContext, UnitOfWork } from "@pf/db";
import {
	type AppError,
	type AuditWriter,
	type Clock,
	type CommandHandler,
	type IdGenerator,
	type Instant,
	Result,
} from "@pf/kernel";
import type { Actor } from "../../domain/actor.ts";
import { ActorKey } from "../../domain/actor-key.ts";
import {
	type GithubProviderError,
	GithubRejectedError,
	githubProviderErrorOf,
	OAuthStateInvalidError,
} from "../../domain/errors.ts";
import { Session } from "../../domain/session";
import { SessionId } from "../../domain/session-id";
import { UserId } from "../../domain/user-id";
import type { GithubClient, GithubProfile } from "../../port/github-client.ts";
import type { OAuthStateCodec } from "../../port/oauth-state-codec.ts";
import type { SessionRepository } from "../../port/session-repository.ts";
import type { TokenGenerator } from "../../port/token-generator.ts";
import type { TokenHasher } from "../../port/token-hasher.ts";
import type { UserRepository } from "../../port/user-repository.ts";
import type { DisplayNamePolicy } from "../../service/display-name-policy.ts";
import type { ReturnToSanitizer } from "../../service/return-to-sanitizer.ts";
import type { SessionPolicy } from "../../service/session-policy.ts";
import { captureAppError } from "../capture-app-error.ts";
import type { CookieSpec } from "../cookie-spec.ts";

export type CompleteGithubLoginInput = {
	readonly code: string | undefined;
	readonly state: string | undefined;
	readonly error: string | undefined;
	readonly stateCookie: string | undefined;
	/** 감사 행의 추적 식별자 — 호출자가 넘긴다. */
	readonly traceId: string;
};

/** 성공이면 새 세션 쿠키와 돌아갈 경로, 사용자가 GitHub 에서 거부했으면 `loginError` 를 붙인 경로다. */
export type LoginResult =
	| {
			readonly kind: "signed_in";
			readonly redirectTo: string;
			readonly sessionCookie: CookieSpec;
			readonly clearOauthCookie: CookieSpec;
	  }
	| {
			readonly kind: "denied";
			readonly redirectTo: string;
			readonly clearOauthCookie: CookieSpec;
	  };

export type CompleteGithubLoginDeps = {
	readonly uow: UnitOfWork;
	readonly codec: OAuthStateCodec;
	readonly github: GithubClient;
	readonly users: UserRepository;
	readonly sessions: SessionRepository;
	readonly tokens: TokenGenerator;
	readonly hasher: TokenHasher;
	readonly policy: SessionPolicy;
	readonly displayNames: DisplayNamePolicy;
	readonly sanitizer: ReturnToSanitizer;
	readonly audit: AuditWriter<TxContext>;
	readonly ids: IdGenerator;
	readonly clock: Clock;
	/** 콜백의 GitHub 호출 둘(교환·프로필)이 나눠 쓰는 마감 하나(ms). 핸들러 제한 10초 안쪽이어야 한다. */
	readonly githubDeadlineMs: number;
	readonly cookieNames: { readonly session: string; readonly oauth: string };
};

/** 실패 감사의 reason — 지표 라벨이라 이 다섯 값에서 늘리지 않는다(GitHub 고유 코드는 detail.providerError 로만 남는다). */
type FailureReason =
	| "state_invalid"
	| "state_expired"
	| "github_rejected"
	| "github_unavailable"
	| "user_denied";

const DENIED_QUERY_KEY = "loginError";
const DENIED_QUERY_VALUE = "user_denied";
// 상대 경로를 URL 로 풀 때만 쓰는 자리표시 출처 — 결과에는 경로·쿼리·해시만 남긴다.
const PLACEHOLDER_ORIGIN = "http://placeholder.invalid";

/** returnTo 에 `loginError` 쿼리를 더한 상대 경로. 이미 쿼리·해시가 있어도 파서로 붙인다. */
function withDeniedQuery(returnTo: string): string {
	const url = new URL(returnTo, PLACEHOLDER_ORIGIN);
	url.searchParams.set(DENIED_QUERY_KEY, DENIED_QUERY_VALUE);
	return `${url.pathname}${url.search}${url.hash}`;
}

/** GithubRejectedError 의 details 에서 허용 목록을 거친 GitHub 오류 코드를 꺼낸다. */
function providerErrorOf(error: AppError): GithubProviderError {
	const details = error.details;
	if (typeof details === "object" && details !== null) {
		return githubProviderErrorOf(Reflect.get(details, "providerError"));
	}
	return "other";
}

export class CompleteGithubLogin
	implements
		CommandHandler<CompleteGithubLoginInput, LoginResult, Actor | undefined>
{
	readonly #deps: CompleteGithubLoginDeps;

	constructor(deps: CompleteGithubLoginDeps) {
		this.#deps = deps;
	}

	async execute(
		ctx: Actor | undefined,
		input: CompleteGithubLoginInput,
	): Promise<Result<LoginResult, AppError>> {
		const { codec, sanitizer, clock, cookieNames } = this.#deps;
		const now = clock.now();
		const clearOauthCookie: CookieSpec = {
			name: cookieNames.oauth,
			value: "",
			maxAgeSeconds: 0,
		};

		if (input.error !== undefined) {
			const provider = githubProviderErrorOf(input.error);
			if (provider !== "access_denied") {
				// 사용자 거부가 아니라 설정·앱 상태 오류다 — 거부로 접지 않는다.
				return this.#fail(
					ctx,
					input,
					new GithubRejectedError({ details: { providerError: provider } }),
					"github_rejected",
					{ providerError: provider },
				);
			}
			return this.#denied(ctx, input, now, clearOauthCookie);
		}

		const opened = await codec.open(input.stateCookie, input.state, now);
		if (!opened.ok) {
			const reason =
				opened.error instanceof OAuthStateInvalidError
					? "state_invalid"
					: "state_expired";
			return this.#fail(ctx, input, opened.error, reason, {});
		}
		const payload = opened.value;
		if (input.code === undefined || input.code === "") {
			return this.#fail(
				ctx,
				input,
				new OAuthStateInvalidError(),
				"state_invalid",
				{},
			);
		}

		// 마감 신호는 호출마다 하나 — 실패 시점에 이 신호가 끊겼는지로 마감 초과를 다른 장애와 구분한다.
		const deadline = AbortSignal.timeout(this.#deps.githubDeadlineMs);
		const profile = await this.#fetchGithubProfile(
			input.code,
			payload.verifier,
			deadline,
		);
		if (!profile.ok) {
			const error = profile.error;
			if (error instanceof GithubRejectedError) {
				return this.#fail(ctx, input, error, "github_rejected", {
					providerError: providerErrorOf(error),
				});
			}
			return this.#fail(ctx, input, error, "github_unavailable", {
				deadlineExceeded: deadline.aborted,
			});
		}

		const signedIn = await this.#signIn(ctx, input, profile.value);
		if (!signedIn.ok) {
			return signedIn;
		}
		return Result.ok({
			kind: "signed_in",
			redirectTo: sanitizer.sanitize(payload.returnTo),
			sessionCookie: signedIn.value,
			clearOauthCookie,
		});
	}

	/** 사용자가 GitHub 에서 거부했다 — 오류가 아니라 정상 분기라 `loginError` 를 붙여 돌려보낸다. */
	async #denied(
		ctx: Actor | undefined,
		input: CompleteGithubLoginInput,
		now: Instant,
		clearOauthCookie: CookieSpec,
	): Promise<Result<LoginResult, AppError>> {
		const { codec, sanitizer } = this.#deps;
		// 봉인값이 없거나 틀려도 거부 응답은 낸다 — 돌아갈 곳만 "/" 로 떨어진다.
		const opened = await codec.open(input.stateCookie, input.state, now);
		const returnTo = opened.ok
			? sanitizer.sanitize(opened.value.returnTo)
			: "/";
		const recorded = await this.#recordFailure(
			ctx,
			input,
			"denied",
			"user_denied",
			{ providerError: "access_denied" },
		);
		if (!recorded.ok) {
			return recorded;
		}
		return Result.ok({
			kind: "denied",
			redirectTo: withDeniedQuery(returnTo),
			clearOauthCookie,
		});
	}

	/** 외부 호출 둘 — 트랜잭션 밖이다. 토큰은 이 함수 밖으로 나가지 않는다. */
	async #fetchGithubProfile(
		code: string,
		verifier: string,
		signal: AbortSignal,
	): Promise<Result<GithubProfile, AppError>> {
		const { github } = this.#deps;
		return captureAppError(async () => {
			const token = await github.exchange(code, verifier, signal);
			return github.fetchProfile(token, signal);
		});
	}

	/** 계정 upsert·새 세션·이전 세션 만료·감사를 한 트랜잭션으로 한다. 돌려주는 것은 세션 쿠키 지시다. */
	async #signIn(
		ctx: Actor | undefined,
		input: CompleteGithubLoginInput,
		profile: GithubProfile,
	): Promise<Result<CookieSpec, AppError>> {
		const {
			uow,
			users,
			sessions,
			tokens,
			hasher,
			policy,
			displayNames,
			audit,
			ids,
			cookieNames,
		} = this.#deps;
		// 이름·토큰·id 는 tx 밖에서 만든다 — tx 를 짧게 쥔다.
		const newUserId = UserId.of(ids.next());
		const defaultName = displayNames.fromGithubLogin(
			profile.login,
			newUserId.value,
		);
		const token = tokens.newToken();
		const sessionId = SessionId.of(ids.next());
		const tokenHash = hasher.hash(token);

		const done = await uow.run(
			(tx) =>
				captureAppError(async () => {
					const user = await users.upsertByGithubId(
						tx,
						profile,
						tx.now,
						newUserId,
						defaultName,
					);
					await sessions.add(
						tx,
						Session.of({
							id: sessionId,
							tokenHash,
							userId: user.id,
							createdAt: tx.now,
							lastSeenAt: tx.now,
							expiresAt: policy.expiresAtFrom(tx.now),
						}),
					);
					// 이전 세션(익명이거나 다른 사용자)은 같은 tx 에서 즉시 만료시킨다 — 세션 고정 공격을 막는 회전이다.
					if (ctx !== undefined) {
						await sessions.expireNow(tx, ctx.sessionId, tx.now);
					}
					await audit.record(tx, {
						category: "auth",
						action: "login_succeeded",
						actorRole: "user",
						actorKey: ActorKey.forUser(user.id).value,
						outcome: "success",
						traceId: input.traceId,
						detail: {},
					});
				}),
			{ name: "identity.complete_github_login" },
		);
		if (!done.ok) {
			return done;
		}
		return Result.ok({
			name: cookieNames.session,
			value: token.reveal(),
			maxAgeSeconds: policy.cookieMaxAgeSeconds,
		});
	}

	/** 실패 감사를 남기고 그 오류를 돌려준다. 감사 tx 자체가 실패하면 그 오류가 우선한다. */
	async #fail(
		ctx: Actor | undefined,
		input: CompleteGithubLoginInput,
		error: AppError,
		reason: FailureReason,
		detail: Readonly<Record<string, unknown>>,
	): Promise<Result<never, AppError>> {
		const recorded = await this.#recordFailure(
			ctx,
			input,
			"failed",
			reason,
			detail,
		);
		return recorded.ok ? Result.err(error) : recorded;
	}

	/** 실패 감사 한 행을 별도 짧은 tx 로 남긴다 — 본 작업은 롤백되거나 시작되지 않았으므로 같은 tx 가 없다. */
	#recordFailure(
		ctx: Actor | undefined,
		input: CompleteGithubLoginInput,
		outcome: "failed" | "denied",
		reason: FailureReason,
		detail: Readonly<Record<string, unknown>>,
	): Promise<Result<void, AppError>> {
		const { uow, audit } = this.#deps;
		// 로그인 전이라 행위자는 anonymous 다. 익명 세션이면 그 세션 키를 싣고, 아니면 생략한다.
		const actorKey =
			ctx !== undefined && ctx.kind === "anonymous"
				? ctx.actorKey.value
				: undefined;
		return uow.run(
			(tx) =>
				captureAppError(() =>
					audit.record(tx, {
						category: "auth",
						action: "login_failed",
						actorRole: "anonymous",
						...(actorKey !== undefined && { actorKey }),
						outcome,
						reasonCode: reason,
						traceId: input.traceId,
						detail,
					}),
				),
			{ name: "identity.login_failed" },
		);
	}
}
