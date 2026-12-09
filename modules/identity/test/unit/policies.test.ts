// identity service 시험 골격(S2-1~S2-4) — 이름만 표시한 todo 다. 본문은 구현 행이 채운다.
import { describe, expect, test } from "bun:test";
import { Result } from "@pf/kernel";
import { GithubId, Session, UserAccount } from "../../src";
import {
	type Actor,
	AdminActor,
	AnonymousActor,
	UserActor,
} from "../../src/domain/actor";
import { DisplayName } from "../../src/domain/display-name";
import { SessionId } from "../../src/domain/session-id";
import { UserId } from "../../src/domain/user-id";
import { ActorFactory } from "../../src/service/actor-factory";
import { AdminPolicy } from "../../src/service/admin-policy";
import { tokenHashOf } from "../support/builders";

const actorfactory = new ActorFactory();
const userid = UserId.of("b");
const userid_other = UserId.of("c");
const useractor = actorfactory.build(
	Session.of({
		id: SessionId.of("abc"),
		userId: userid,
		tokenHash: tokenHashOf(1000),
		createdAt: new Date(2026, 12, 3, 15, 46, 40),
		expiresAt: new Date(2026, 12, 3, 16, 46, 40),
		lastSeenAt: new Date(2026, 12, 3, 15, 56, 40),
	}),
	UserAccount.of({
		id: userid,
		githubId: Result.unwrapOrThrow(GithubId.from(42n)),
		login: "login",
		displayName: Result.unwrapOrThrow(DisplayName.create("옥토캣")),
		createdAt: new Date(2026, 12, 3, 15, 46, 40),
		lastLoginAt: new Date(2026, 12, 8, 15, 46, 40),
	}),
	false,
);
const useractor_other = actorfactory.build(
	Session.of({
		id: SessionId.of("abc"),
		userId: userid_other,
		tokenHash: tokenHashOf(1000),
		createdAt: new Date(2026, 12, 3, 15, 46, 40),
		expiresAt: new Date(2026, 12, 3, 16, 46, 40),
		lastSeenAt: new Date(2026, 12, 3, 15, 56, 40),
	}),
	UserAccount.of({
		id: userid_other,
		githubId: Result.unwrapOrThrow(GithubId.from(42n)),
		login: "login",
		displayName: Result.unwrapOrThrow(DisplayName.create("옥토캣")),
		createdAt: new Date(2026, 12, 3, 15, 46, 40),
		lastLoginAt: new Date(2026, 12, 8, 15, 46, 40),
	}),
	false,
);

const adminacor = actorfactory.build(
	Session.of({
		id: SessionId.of("abc"),
		userId: userid,
		tokenHash: tokenHashOf(1000),
		createdAt: new Date(2026, 12, 3, 15, 46, 40),
		expiresAt: new Date(2026, 12, 3, 16, 46, 40),
		lastSeenAt: new Date(2026, 12, 3, 15, 56, 40),
	}),
	UserAccount.of({
		id: userid,
		githubId: Result.unwrapOrThrow(GithubId.from(42n)),
		login: "login",
		displayName: Result.unwrapOrThrow(DisplayName.create("옥토캣")),
		createdAt: new Date(2026, 12, 3, 15, 46, 40),
		lastLoginAt: new Date(2026, 12, 8, 15, 46, 40),
	}),
	true,
);
const anonymous = actorfactory.build(
	Session.of({
		id: SessionId.of("abc"),
		userId: userid,
		tokenHash: tokenHashOf(1000),
		createdAt: new Date(2026, 12, 3, 15, 46, 40),
		expiresAt: new Date(2026, 12, 3, 16, 46, 40),
		lastSeenAt: new Date(2026, 12, 3, 15, 56, 40),
	}),
	null,
	false,
);
const hash = new Set<bigint>();
hash.add(5n);
const adminpolicy = new AdminPolicy(hash);
const emptypolicy = new AdminPolicy(new Set<bigint>());

describe("identity service 정책", () => {
	test.todo(
		"S2-1 SessionPolicy 는 만료 시각을 계산하고 1시간 갱신 경계를 지킨다",
	);
	test.todo("S2-3 ReturnToSanitizer 는 오픈 리다이렉트를 막는다");
	test.todo(
		"S2-3 PkceService 는 RFC 7636 부록 B 벡터와 같은 challenge 를 낸다",
	);
	// 직접 작성(H): 테스트 코드는 직접 작성하였다.
	test("S2-4 AdminPolicy 는 로그인 이름이 같아도 숫자 ID 가 다르면 거절한다", () => {
		const asActor: Actor = useractor;
		const asOthActor: Actor = useractor_other;
		expect(asActor instanceof UserActor).toBe(true);
		expect(asOthActor instanceof UserActor).toBe(true);
		if (!(asActor instanceof UserActor)) throw new Error("실패해야한다.");
		if (!(asOthActor instanceof UserActor)) throw new Error("실패해야한다.");
		expect(asActor.canEdit(asActor.userId)).toBe(true);
		expect(asActor.canEdit(asOthActor.userId)).toBe(false);
		expect(adminacor instanceof AdminActor).toBe(true);
		if (!(adminacor instanceof AdminActor)) throw new Error("실패해야한다.");
		expect(adminacor.canEdit(adminacor.userId)).toBe(false);
		expect(adminacor.canEdit(null)).toBe(false);
		expect(anonymous instanceof AnonymousActor).toBe(true);
		if (!(anonymous instanceof AnonymousActor))
			throw new Error("실패해야한다.");
		expect(anonymous.canEdit(null)).toBe(false);
		expect(adminpolicy.isAdmin(Result.unwrapOrThrow(GithubId.from(5n)))).toBe(
			true,
		);
		expect(emptypolicy.isAdmin(Result.unwrapOrThrow(GithubId.from(5n)))).toBe(
			false,
		);
		// AI 수정: 제목의 조건(로그인 이름은 같고 숫자 ID 만 다름)을 직접 검증하는 단언을 추가했다.
		// useractor 는 login "login" 이고 githubId 42n 이다. 허용 집합({5n})에 42n 이 없으므로 거절돼야 한다.
		expect(adminpolicy.isAdmin(Result.unwrapOrThrow(GithubId.from(42n)))).toBe(
			false,
		);

		//admin policy 방어적 복사 테스트. set 을 수정하여도 AdminPolicy 에 적용된 Set 은 변경되지 않는다.
		//5n 은 생성 시 설정되었으므로 true 이고 6n은 이후 추가되었으므로 false 여야한다.
		hash.add(6n);
		expect(adminpolicy.isAdmin(Result.unwrapOrThrow(GithubId.from(5n)))).toBe(
			true,
		);
		expect(adminpolicy.isAdmin(Result.unwrapOrThrow(GithubId.from(6n)))).toBe(
			false,
		);
	});
	// 직접 작성 끝
});
