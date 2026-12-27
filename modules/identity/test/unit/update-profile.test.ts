// 표시 이름 변경 시험(L2) — 본문 `executeIn` 만 본다. 멱등 선점·재생은 Idempotent(kernel)·L3 가 본다.
import { describe, expect, test } from "bun:test";
import { Result } from "@pf/kernel";
import { AdminActor, AnonymousActor, UserActor } from "../../src/domain/actor";
import { ActorKey } from "../../src/domain/actor-key";
import { DisplayName } from "../../src/domain/display-name";
import {
	InvalidDisplayNameError,
	LoginRequiredError,
} from "../../src/domain/errors";
import { GithubId } from "../../src/domain/github-id";
import { SessionId } from "../../src/domain/session-id";
import { UserId } from "../../src/domain/user-id";
import { UpdateProfile } from "../../src/usecase/command/update-profile";
import { SESSION_UUID, T0, USER_UUID } from "../support/builders";
import { fakeTx } from "../support/fake-unit-of-work";
import { InMemoryUserRepository } from "../support/in-memory-user-repository";

const sessionId = SessionId.of(SESSION_UUID);
const userId = UserId.of(USER_UUID);

async function setup() {
	const users = new InMemoryUserRepository();
	await users.upsertByGithubId(
		fakeTx(T0),
		{ id: 1n, login: "octocat", avatarUrl: "u" },
		T0,
		userId,
		Result.unwrapOrThrow(DisplayName.create("옥토캣")),
	);
	const fields = {
		actorKey: ActorKey.forUser(userId),
		sessionId,
		userId,
		githubId: Result.unwrapOrThrow(GithubId.from(1n)),
		displayName: Result.unwrapOrThrow(DisplayName.create("옥토캣")),
	};
	return { users, usecase: new UpdateProfile({ users }), fields };
}

describe("UpdateProfile.executeIn", () => {
	test("정상 이름이면 저장하고 MeView 를 돌려준다", async () => {
		const s = await setup();
		const out = await s.usecase.executeIn(fakeTx(T0), new UserActor(s.fields), {
			displayName: "새이름",
		});
		expect(out.ok && out.value).toEqual({
			kind: "user",
			userId: USER_UUID,
			displayName: "새이름",
			isAdmin: false,
		});
		expect(s.users.all()[0]?.displayName.value).toBe("새이름");
	});

	test("관리자도 자기 이름을 바꾼다 — isAdmin 은 true 로 돌려준다", async () => {
		const s = await setup();
		const out = await s.usecase.executeIn(
			fakeTx(T0),
			new AdminActor(s.fields),
			{ displayName: "관리자" },
		);
		expect(out.ok && out.value.isAdmin).toBe(true);
	});

	test("익명은 login_required 이고 저장하지 않는다", async () => {
		const s = await setup();
		const out = await s.usecase.executeIn(
			fakeTx(T0),
			new AnonymousActor({ actorKey: s.fields.actorKey, sessionId }),
			{ displayName: "새이름" },
		);
		expect(!out.ok && out.error).toBeInstanceOf(LoginRequiredError);
		expect(s.users.all()[0]?.displayName.value).toBe("옥토캣");
	});

	test.each([
		["a", "length"],
		["a".repeat(21), "length"],
		[" 앞공백", "edge_space"],
		["a\nb", "control"],
		["ab\u202Ecd", "invisible"],
	] as const)(
		"규칙에 안 맞는 이름 %p 는 invalid_display_name(%s)이고 원문을 싣지 않는다",
		async (raw, rule) => {
			const s = await setup();
			const out = await s.usecase.executeIn(
				fakeTx(T0),
				new UserActor(s.fields),
				{ displayName: raw },
			);
			expect(!out.ok && out.error).toBeInstanceOf(InvalidDisplayNameError);
			expect(!out.ok && (out.error as InvalidDisplayNameError).rule).toBe(rule);
			expect(JSON.stringify(!out.ok && out.error.details)).not.toContain(raw);
			expect(s.users.all()[0]?.displayName.value).toBe("옥토캣");
		},
	);

	test("계정이 사라진 세션은 login_required", async () => {
		const s = await setup();
		const gone = new UserActor({
			...s.fields,
			userId: UserId.of("01900000-0000-7000-8000-0000000000bb"),
		});
		const out = await s.usecase.executeIn(fakeTx(T0), gone, {
			displayName: "새이름",
		});
		expect(!out.ok && out.error).toBeInstanceOf(LoginRequiredError);
	});
});
