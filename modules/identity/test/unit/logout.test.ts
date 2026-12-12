// 로그아웃 시험(L2) — 세션 없음은 tx 없이, 있음은 만료+감사, 두 번째는 같은 결과(감사 없음).
import { describe, expect, test } from "bun:test";
import { Result, TransientError } from "@pf/kernel";
import { FakeClock } from "@pf/testkit";
import { AdminActor, AnonymousActor, UserActor } from "../../src/domain/actor";
import { ActorKey } from "../../src/domain/actor-key";
import { DisplayName } from "../../src/domain/display-name";
import { GithubId } from "../../src/domain/github-id";
import { UserId } from "../../src/domain/user-id";
import { Logout } from "../../src/usecase/command/logout";
import { sessionOf, T0, tokenHashOf, USER_UUID } from "../support/builders";
import { FakeUnitOfWork, fakeTx } from "../support/fake-unit-of-work";
import { InMemorySessionStore } from "../support/in-memory-session-store";
import { RecordingAuditWriter } from "../support/recording-audit-writer";

const TRACE = "01900000-0000-7000-8000-0000000000ff";

async function setup() {
	const clock = new FakeClock(T0);
	const uow = new FakeUnitOfWork(clock);
	const store = new InMemorySessionStore();
	const audit = new RecordingAuditWriter();
	const session = sessionOf({ tokenHash: tokenHashOf(1) });
	await store.add(fakeTx(T0), session);
	const logout = new Logout({
		uow,
		sessions: store,
		audit,
		cookieName: "pf_session",
	});
	const base = {
		actorKey: ActorKey.forSession(session.id),
		sessionId: session.id,
	};
	return { clock, uow, store, audit, session, logout, base };
}

const CLEAR = { name: "pf_session", value: "", maxAgeSeconds: 0 };

describe("Logout", () => {
	test("세션이 없으면 tx 없이 쿠키 삭제 지시만 돌려준다", async () => {
		const s = await setup();
		const out = await s.logout.execute(undefined, { traceId: TRACE });
		expect(out.ok && out.value).toEqual({ clearCookie: CLEAR });
		expect(s.uow.runs).toBe(0);
		expect(s.audit.entries).toHaveLength(0);
	});

	test("익명 세션은 만료시키고 anonymous 감사를 한 건 남긴다", async () => {
		const s = await setup();
		const ctx = new AnonymousActor(s.base);
		const out = await s.logout.execute(ctx, { traceId: TRACE });
		expect(out.ok && out.value).toEqual({ clearCookie: CLEAR });
		const after = await s.store.findWithUserByTokenHash(tokenHashOf(1));
		expect(after?.session.isExpired(T0)).toBe(true);
		expect(s.audit.entries).toEqual([
			{
				category: "auth",
				action: "logout",
				actorRole: "anonymous",
				actorKey: `session:${s.session.id.value}`,
				outcome: "success",
				traceId: TRACE,
				detail: {},
			},
		]);
	});

	test("로그인 사용자·관리자는 감사 행위자 역할이 user·admin 이다", async () => {
		const userFields = {
			userId: UserId.of(USER_UUID),
			githubId: Result.unwrapOrThrow(GithubId.from(1n)),
			displayName: Result.unwrapOrThrow(DisplayName.create("옥토캣")),
		};
		const asUser = await setup();
		await asUser.logout.execute(
			new UserActor({ ...asUser.base, ...userFields }),
			{ traceId: TRACE },
		);
		expect(asUser.audit.entries[0]?.actorRole).toBe("user");

		const asAdmin = await setup();
		await asAdmin.logout.execute(
			new AdminActor({ ...asAdmin.base, ...userFields }),
			{ traceId: TRACE },
		);
		expect(asAdmin.audit.entries[0]?.actorRole).toBe("admin");
	});

	test("두 번 불러도 같은 결과이고 감사는 한 건이다", async () => {
		const s = await setup();
		const ctx = new AnonymousActor(s.base);
		const first = await s.logout.execute(ctx, { traceId: TRACE });
		const second = await s.logout.execute(ctx, { traceId: TRACE });
		expect(second).toEqual(first);
		expect(s.audit.entries).toHaveLength(1);
	});

	test("저장소 장애는 오류로 돌려준다", async () => {
		const s = await setup();
		s.store.failNextWith(new TransientError({ message: "장애" }));
		const out = await s.logout.execute(new AnonymousActor(s.base), {
			traceId: TRACE,
		});
		expect(!out.ok && out.error).toBeInstanceOf(TransientError);
		expect(s.audit.entries).toHaveLength(0);
	});
});
