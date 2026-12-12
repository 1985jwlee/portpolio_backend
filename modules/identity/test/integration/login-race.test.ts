// 로그인 경합 통합 시험(L3) — 같은 github_id 로 동시에 두 번 로그인해도 계정은 한 건이다.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { Result } from "@pf/kernel";
import { FakeIdGenerator } from "@pf/testkit";
import { HmacOAuthStateCodec } from "../../src/adapter/crypto/oauth-state-codec";
import { Sha256TokenHasher } from "../../src/adapter/crypto/sha256-token-hasher";
import { PgSessionRepository } from "../../src/adapter/postgres/session-repository";
import { PgUserRepository } from "../../src/adapter/postgres/user-repository";
import { DisplayNamePolicy } from "../../src/service/display-name-policy";
import { ReturnToSanitizer } from "../../src/service/return-to-sanitizer";
import { SessionPolicy } from "../../src/service/session-policy";
import { CompleteGithubLogin } from "../../src/usecase/command/complete-github-login";
import { T0 } from "../support/builders";
import { FakeGithubClient } from "../support/fake-github-client";
import {
	SequenceTokenGenerator,
	tokenText,
} from "../support/sequence-token-generator";
import { type Harness, SETUP_TIMEOUT_MS, startHarness } from "./login-harness";

const TEST_TIMEOUT_MS = 30_000;
const codec = new HmacOAuthStateCodec(new Uint8Array(32).fill(5));
let h: Harness;

beforeAll(async () => {
	h = await startHarness();
}, SETUP_TIMEOUT_MS);
afterAll(async () => {
	await h?.close();
});
beforeEach(async () => {
	await h.reset();
});

test(
	"같은 github_id 로 두 execute 를 동시에 부르면 user_account 는 1행이고 세션은 2행이다",
	async () => {
		// 두 사용자 id 후보는 서로 달라야 upsert 가 한쪽을 버리는 경로가 드러난다.
		const make = (ids: FakeIdGenerator, token: string) =>
			new CompleteGithubLogin({
				uow: h.uow,
				codec,
				github: new FakeGithubClient(),
				users: new PgUserRepository(),
				sessions: new PgSessionRepository(h.pool.read),
				tokens: new SequenceTokenGenerator([tokenText(token)]),
				hasher: new Sha256TokenHasher(),
				policy: Result.unwrapOrThrow(SessionPolicy.create(7)),
				displayNames: new DisplayNamePolicy(),
				sanitizer: new ReturnToSanitizer(),
				audit: h.audit,
				ids,
				clock: h.clock,
				githubDeadlineMs: 8_000,
				cookieNames: { session: "pf_session", oauth: "pf_oauth" },
			});
		const input = {
			code: "c",
			state: "s",
			error: undefined,
			stateCookie: await codec.seal({
				state: "s",
				verifier: "v".repeat(43),
				returnTo: "/",
				exp: Math.floor(T0.getTime() / 1000) + 600,
			}),
			traceId: "01900000-0000-7000-8000-0000000000ff",
		};
		const [a, b] = await Promise.all([
			make(new FakeIdGenerator(100), "A").execute(undefined, input),
			make(new FakeIdGenerator(200), "B").execute(undefined, input),
		]);
		expect(a.ok && b.ok).toBe(true);
		const [users] = await h.admin.unsafe(
			"select count(*)::int as n from identity.user_account",
		);
		const [sessions] = await h.admin.unsafe(
			"select count(*)::int as n from identity.session",
		);
		expect(users.n).toBe(1);
		expect(sessions.n).toBe(2);
	},
	TEST_TIMEOUT_MS,
);
