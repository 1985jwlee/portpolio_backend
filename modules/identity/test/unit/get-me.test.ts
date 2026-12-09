// GetMe·AnonymousNamePolicy 시험(U1~U5) — 행위자를 받아 응답 뷰를 만든다. 시계·난수·DB 를 쓰지 않는다.
import { describe, expect, test } from "bun:test";
import { Result } from "@pf/kernel";
import { AdminActor, AnonymousActor, UserActor } from "../../src/domain/actor";
import { ActorKey } from "../../src/domain/actor-key";
import { SessionId } from "../../src/domain/session-id";
import { AnonymousNamePolicy } from "../../src/service/anonymous-name-policy";
import { GetMe } from "../../src/usecase/query/get-me";
import { SESSION_UUID, userOf } from "../support/builders";

const names = new AnonymousNamePolicy();
const getMe = new GetMe({ anonymousNames: names });
const sessionId = SessionId.of(SESSION_UUID);
const user = userOf();

const userProps = {
	actorKey: ActorKey.forUser(user.id),
	sessionId,
	userId: user.id,
	githubId: user.githubId,
	displayName: user.displayName,
};

describe("AnonymousNamePolicy.nameFor (U1)", () => {
	test("고정 uuid 는 고정 이름이다(리터럴)", () => {
		expect(
			names.nameFor(SessionId.of("0192f3a4-7b1c-7def-8123-456789abcdef")).value,
		).toBe("손님-305c");
		expect(names.nameFor(sessionId).value).toBe("손님-18da");
	});

	test("같은 id 는 같은 이름이고 형식은 손님-16진4자다", () => {
		const first = names.nameFor(sessionId).value;
		expect(names.nameFor(sessionId).value).toBe(first);
		expect(first).toMatch(/^손님-[0-9a-f]{4}$/u);
	});
});

describe("GetMe.execute", () => {
	test("U2 익명 — userId·locale 키가 없다", async () => {
		const actor = new AnonymousActor({
			actorKey: ActorKey.forSession(sessionId),
			sessionId,
		});
		const view = Result.unwrapOrThrow(await getMe.execute(actor));
		expect(view).toEqual({
			kind: "anonymous",
			displayName: names.nameFor(sessionId).value,
			isAdmin: false,
		});
		expect(Object.keys(view).sort()).toEqual([
			"displayName",
			"isAdmin",
			"kind",
		]);
	});

	test("U3 일반 사용자 — userId 는 문자열이다", async () => {
		const view = Result.unwrapOrThrow(
			await getMe.execute(new UserActor(userProps)),
		);
		expect(view.kind).toBe("user");
		expect(typeof view.userId).toBe("string");
		expect(view.userId).toBe(user.id.value);
		expect(view.displayName).toBe(user.displayName.value);
		expect(view.isAdmin).toBe(false);
	});

	test("U4 관리자 — user 로 보이고 isAdmin 이 참이다", async () => {
		const view = Result.unwrapOrThrow(
			await getMe.execute(new AdminActor(userProps)),
		);
		expect(view.kind).toBe("user");
		expect(view.userId).toBe(user.id.value);
		expect(view.isAdmin).toBe(true);
	});

	test("U5 직렬화 — githubId(bigint)가 뷰에 없어 JSON.stringify 가 던지지 않는다", async () => {
		for (const actor of [new UserActor(userProps), new AdminActor(userProps)]) {
			const view = Result.unwrapOrThrow(await getMe.execute(actor));
			const json = JSON.stringify(view);
			expect(Object.keys(view)).not.toContain("githubId");
			expect(json).not.toContain(user.githubId.value.toString());
		}
	});
});
