// identity service 시험(S2-1~S2-4) — S2-4(AdminPolicy·canEdit)는 구현됐고, 나머지는 이름만 표시한 todo 다. 본문은 구현 행이 채운다.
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
import { fixtureDates, tokenHashOf } from "../support/builders";

// 직접 작성(H): 날짜 데이터를 테스트하기 쉽게 한곳에서 처리하고, 각 항목에서 입력하지 않도록 한다.
// AI 수정: 이 블록은 날짜 상수뿐 아니라 아래 액터 픽스처(actorfactory~anonymous)까지 덮는다. 이유 줄이 상수만 말해 블록 범위와 어긋나서 아래 한 줄을 덧붙인다(리뷰 지적). 날짜 상수와 액터 픽스처: 시험 공용 값이라 각 항목에 날짜·액터 생성을 되풀이해 적지 않는다.
// AI 수정: 날짜 값의 정의를 `support/builders.ts` 의 `fixtureDates()` 로 옮겼다(두 시험 파일이 같이 쓰고, 호출마다 새 `Date` 라 파일 간 공유가 없다). 값도 바꿨다 — 원래 `new Date(2026, 12, 3, …)` 는 월 인덱스 12(0 기반)라 2027-01-03 이었고 `TZ` 를 지정하면 UTC 시각도 달랐다(`bun test` 는 지정이 없으면 UTC). 지금은 `Date.UTC(2026, 11, …)` 로 시간대와 무관한 2026-12-03·08 이다. 아래 픽스처가 쓰는 이름(`createdAt` 등)은 유지했다. 아래 픽스처에서 `new Date(...)` 를 이 이름들로 바꾼 치환은 사용자 작성(H)이고, AI 는 이 정의 줄과 첫 Session 픽스처의 단축 표기만 바꿨다.
const { createdAt, expiresAt, lastSeenAt, lastLoginAt } = fixtureDates();

const actorfactory = new ActorFactory();
const userid = UserId.of("b");
const userid_other = UserId.of("c");
const useractor = actorfactory.build(
	Session.of({
		id: SessionId.of("abc"),
		userId: userid,
		tokenHash: tokenHashOf(1000),
		// AI 수정: 값과 이름이 같은 속성을 단축 표기로 줄였다(아래 다른 픽스처와 같은 모양, 리뷰 지적). 직전 단계의 `createdAt: createdAt` 과 의미가 같다(HEAD 대비 날짜 값 변경은 위 정의 줄의 주석에 적은 그대로).
		createdAt,
		expiresAt,
		lastSeenAt,
	}),
	UserAccount.of({
		id: userid,
		githubId: Result.unwrapOrThrow(GithubId.from(42n)),
		login: "login",
		displayName: Result.unwrapOrThrow(DisplayName.create("옥토캣")),
		createdAt,
		lastLoginAt,
	}),
	false,
);
const useractor_other = actorfactory.build(
	Session.of({
		id: SessionId.of("abc"),
		userId: userid_other,
		tokenHash: tokenHashOf(1000),
		createdAt,
		expiresAt,
		lastSeenAt,
	}),
	UserAccount.of({
		id: userid_other,
		githubId: Result.unwrapOrThrow(GithubId.from(42n)),
		login: "login",
		displayName: Result.unwrapOrThrow(DisplayName.create("옥토캣")),
		createdAt,
		lastLoginAt,
	}),
	false,
);

const adminacor = actorfactory.build(
	Session.of({
		id: SessionId.of("abc"),
		userId: userid,
		tokenHash: tokenHashOf(1000),
		createdAt,
		expiresAt,
		lastSeenAt,
	}),
	UserAccount.of({
		id: userid,
		githubId: Result.unwrapOrThrow(GithubId.from(42n)),
		login: "login",
		displayName: Result.unwrapOrThrow(DisplayName.create("옥토캣")),
		createdAt,
		lastLoginAt,
	}),
	true,
);
const anonymous = actorfactory.build(
	Session.of({
		id: SessionId.of("abc"),
		userId: userid,
		tokenHash: tokenHashOf(1000),
		createdAt,
		expiresAt,
		lastSeenAt,
	}),
	null,
	false,
);
// 직접 작성 끝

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
	// AI 수정: 이 H 표기는 이유 칸이 비어 있었다(CLAUDE.md §3 은 한 줄 이유를 요구). 이 블록이 고정하는 규칙으로 채웠다(TD-13 13-2).
	// AI 수정: 시험 하나에 섞여 있던 canEdit·AdminPolicy 판정·방어적 복사 세 주제를 시험 셋으로 나눴다(TD-13 13-8 ①). 실패했을 때 어느 규칙이 깨졌는지 제목으로 바로 보이게 하려는 것이고, 기존 단언은 하나도 지우지 않았다.
	// 직접 작성(H): Actor.canEdit 소유권 규칙과 AdminPolicy 의 판정 및 방어적 복사를 시험으로 고정한다.
	test("S2-4 Actor.canEdit 은 일반 유저의 본인 글에서만 true 다", () => {
		const asActor: Actor = useractor;
		const asOthActor: Actor = useractor_other;
		expect(asActor instanceof UserActor).toBe(true);
		expect(asOthActor instanceof UserActor).toBe(true);
		if (!(asActor instanceof UserActor)) throw new Error("실패해야한다.");
		if (!(asOthActor instanceof UserActor)) throw new Error("실패해야한다.");
		expect(asActor.canEdit(asActor.userId)).toBe(true);
		expect(asActor.canEdit(asOthActor.userId)).toBe(false);
		// AI 수정: 값 비교 시험 추가(TD-13 13-6). 값만 같은 새 UserId 는 true, 대소문자만 다른 값은 false.
		// 위 단언은 같은 인스턴스만 넣어서 canEdit 비교가 참조 비교(===)로 바뀌어도 통과한다. 새 인스턴스로 값 비교를 고정한다.
		// 리터럴 "b" 를 쓰면 픽스처 userid 와 값이 우연히 같은 것에 기대게 되므로, 기준 값을 asActor 의 userId 에서 꺼내 쓴다.
		const sameValue = asActor.userId.value;
		// 전제: 대문자 변환이 값을 바꿔야(소문자 글자가 하나 이상 있어야) 아래 false 단언이 대소문자 구분을 시험한다. 소문자가 없으면(대문자·숫자뿐이면) 여기서 먼저 실패해 원인이 보이게 한다.
		expect(sameValue.toUpperCase()).not.toBe(sameValue);
		expect(asActor.canEdit(UserId.of(sameValue))).toBe(true);
		expect(asActor.canEdit(UserId.of(sameValue.toUpperCase()))).toBe(false);
		// AI 수정: 부분 일치로 퇴행하는 비교를 잡는 단언을 추가했다(리뷰 지적). 픽스처 ID 가 한 글자라 위 단언만으로는
		// 첫 글자·접두·접미·포함·길이 무시·trim 비교(author.startsWith(self) 등)가 통과한다. 기준 값의 앞·뒤에 글자를 덧붙인 값과 빈 값은 모두 false 여야 한다.
		// 주의: UserId.of("") 는 UserId 에 형식 검증이 없는 현재에만 만들어진다(user-id.ts). 검증이 생기면 이 줄을 같이 고친다.
		expect(asActor.canEdit(UserId.of(`${sameValue}x`))).toBe(false);
		expect(asActor.canEdit(UserId.of(`x${sameValue}`))).toBe(false);
		expect(asActor.canEdit(UserId.of(""))).toBe(false);
		// 같은 이유로 앞뒤 공백만 다른 값도 false 여야 한다(trim 후 비교하는 변이 방지).
		expect(asActor.canEdit(UserId.of(` ${sameValue} `))).toBe(false);
		// AI 수정: 기반 타입(Actor)으로 든 UserActor 에 canEdit(null) 단언을 추가했다.
		// UserActor.canEdit 인자가 UserId 로 좁혀져 위 asActor(instanceof 로 UserActor 로 좁혀짐)에는 null 을 쓸 수 없다.
		// 그러나 호출부는 Actor 타입으로 들고 있으므로, 기반 canEdit 의 null 가드가 시험 밖에 남지 않게 별도 변수로 고정한다.
		// 이 단언이 없으면 기반 가드를 지워도 시험이 초록이다(실제로는 UserActor 에 null 이 닿아 TypeError).
		const asBase: Actor = useractor;
		expect(asBase.canEdit(null)).toBe(false);
		expect(adminacor instanceof AdminActor).toBe(true);
		if (!(adminacor instanceof AdminActor)) throw new Error("실패해야한다.");
		expect(adminacor.canEdit(adminacor.userId)).toBe(false);
		expect(adminacor.canEdit(null)).toBe(false);
		expect(anonymous instanceof AnonymousActor).toBe(true);
		if (!(anonymous instanceof AnonymousActor))
			throw new Error("실패해야한다.");
		expect(anonymous.canEdit(null)).toBe(false);
	});

	test("S2-4 AdminPolicy 는 로그인 이름이 같아도 숫자 ID 가 다르면 거절한다", () => {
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
	});

	// AI 수정: 이 시험은 모듈 공용 hash 대신 자기 Set 을 쓴다. 공용 hash 에 add(6n) 하면 다른 시험이 같은 adminpolicy 를 쓸 때
	// 실행 순서에 따라 결과가 달라진다(TD-12 12-1 의 --randomize 순서 의존과 같은 종류). 시험을 나눈 뒤에는 특히 그렇다.
	test("S2-4 AdminPolicy 는 생성 뒤 원본 Set 이 바뀌어도 허용 목록이 달라지지 않는다", () => {
		//admin policy 방어적 복사 테스트. set 을 수정하여도 AdminPolicy 에 적용된 Set 은 변경되지 않는다.
		//5n 은 생성 시 설정되었으므로 true 이고 6n은 이후 추가되었으므로 false 여야한다.
		const own = new Set<bigint>([5n]);
		const policy = new AdminPolicy(own);
		own.add(6n);
		expect(policy.isAdmin(Result.unwrapOrThrow(GithubId.from(5n)))).toBe(true);
		expect(policy.isAdmin(Result.unwrapOrThrow(GithubId.from(6n)))).toBe(false);
	});
	// 직접 작성 끝
});
