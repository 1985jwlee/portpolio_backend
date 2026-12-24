// 세션 저장소·UnitOfWork 의 인메모리 가짜 — 시험 지원이다(이름에 .test 없음).
// apps/*/test 는 @pf/identity 를 임포트할 수 없어(B13) 타입은 조립 함수의 인자에서 끌어오고, 저장된 세션은 usecase 가 만든 객체를 그대로 쥔다.
// 만료·갱신 판정은 `Session` 메서드(isExpired·needsTouch·touch)에 맡긴다 — 실물 저장소 SQL 과 같은 경계(`<=`)를 쓴다.
import type { TxContext, UnitOfWork } from "@pf/db";
import type { AppError, Result } from "@pf/kernel";
import type { composeIdentity } from "../../src/compose/identity-routes.ts";

type Sessions = Parameters<typeof composeIdentity>[0]["sessions"];
type Session = Parameters<Sessions["add"]>[1];
type TokenHash = Parameters<Sessions["findWithUserByTokenHash"]>[0];
type UserId = NonNullable<Session["userId"]>;
type User = NonNullable<
	Awaited<ReturnType<Sessions["findWithUserByTokenHash"]>>
>["user"] &
	object;

/** 구조적 사용자 대역 — ActorFactory·GetMe·AdminPolicy 가 읽는 필드만 갖춘다(@pf/identity 를 임포트할 수 없다, B13). */
export function fakeUser(input: {
	readonly id: string;
	readonly githubId: bigint;
	readonly login: string;
	readonly displayName: string;
}): User {
	return {
		id: { value: input.id },
		githubId: { value: input.githubId },
		login: input.login,
		displayName: { value: input.displayName },
	} as unknown as User;
}

const hashKey = (hash: TokenHash): string =>
	Buffer.from(hash.toBytes()).toString("hex");

export class InMemorySessions implements Sessions {
	readonly #byHash = new Map<string, Session>();
	readonly #users = new Map<string, User>();
	#gate: Promise<void> | undefined;

	/** 값이 있으면 조회·갱신·저장이 그 오류를 던진다. */
	lookupError: Error | undefined;
	touchError: Error | undefined;
	addError: Error | undefined;

	/** 호출 기록 — 저장소를 부르지 않아야 하는 경로(A8)와 갱신 횟수(A10·A16)를 본다. */
	lookupCalls = 0;
	touchCalls = 0;
	touchCompleted = 0;

	/** 저장된 세션 수. */
	get size(): number {
		return this.#byHash.size;
	}

	async add(_tx: TxContext, session: Session): Promise<void> {
		if (this.addError !== undefined) {
			throw this.addError;
		}
		this.#byHash.set(hashKey(session.tokenHash), session);
	}

	async findWithUserByTokenHash(
		hash: TokenHash,
	): ReturnType<Sessions["findWithUserByTokenHash"]> {
		this.lookupCalls += 1;
		if (this.lookupError !== undefined) {
			throw this.lookupError;
		}
		const session = this.#byHash.get(hashKey(hash));
		return session === undefined
			? null
			: { session, user: this.#users.get(hashKey(hash)) ?? null };
	}

	async touchIfStale(
		_tx: TxContext,
		id: Parameters<Sessions["touchIfStale"]>[1],
		now: Date,
		newExpiresAt: Date,
		intervalMs: number,
	): Promise<boolean> {
		this.touchCalls += 1;
		// 보류 스위치가 켜져 있으면 풀어 줄 때까지 여기서 붙잡는다.
		await this.#gate;
		if (this.touchError !== undefined) {
			throw this.touchError;
		}
		const found = [...this.#byHash.entries()].find(
			([, session]) => session.id.value === id.value,
		);
		if (found === undefined) {
			return false;
		}
		const [key, session] = found;
		if (session.isExpired(now) || !session.needsTouch(now, intervalMs)) {
			return false;
		}
		this.#byHash.set(
			key,
			session.touch(now, newExpiresAt.getTime() - now.getTime()),
		);
		this.touchCompleted += 1;
		return true;
	}

	async expireNow(
		_tx: TxContext,
		id: Parameters<Sessions["expireNow"]>[1],
		now: Date,
	): Promise<boolean> {
		const found = [...this.#byHash.entries()].find(
			([, session]) => session.id.value === id.value,
		);
		// 없거나 이미 만료면 오류가 아니라 거짓이다(실물과 같다).
		if (found === undefined || found[1].isExpired(now)) {
			return false;
		}
		// 실물은 expires_at·last_seen_at 을 함께 now 로 쓴다(갱신 경합을 닫는 조건) — touch(now, 0) 이 그 두 값을 만든다.
		this.#byHash.set(found[0], found[1].touch(now, 0));
		return true;
	}

	// 일괄 폐기는 worker 의 몫이라 api 시험은 부르지 않는다.
	async expireWhere(): Promise<number> {
		throw new Error("expireWhere 는 api 시험에서 쓰이지 않는다");
	}

	async countActive(): Promise<number> {
		throw new Error("countActive 는 api 시험에서 쓰이지 않는다");
	}

	/** 갱신을 풀어 줄 때까지 붙잡는다. 돌려준 함수를 부르면 풀린다. */
	holdTouch(): () => void {
		let release: () => void = () => undefined;
		this.#gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		return release;
	}

	/** 지금 저장된 세션을 전부 `user` 의 로그인 세션으로 바꾼다 — 조회가 그 사용자를 돌려준다. */
	loginAll(user: User): void {
		for (const [key, session] of this.#byHash) {
			const loggedIn: Session = Object.create(session, {
				userId: { value: user.id },
			});
			this.#byHash.set(key, loggedIn);
			this.#users.set(key, user);
		}
	}

	/** 지금 저장된 세션을 전부 "사용자 행이 없는 로그인 세션" 으로 바꾼다(orphan). */
	markOrphans(): void {
		for (const [key, session] of this.#byHash) {
			// 프로토타입 체인으로 시각 필드와 메서드는 그대로 쓰고 userId 만 덮는다 — `isAnonymous()` 가 거짓이 된다.
			const orphan: Session = Object.create(session, {
				userId: { value: {} as UserId },
			});
			this.#byHash.set(key, orphan);
		}
	}
}

/** `run` 이 곧바로 fn 을 부르는 UoW — 트랜잭션은 없다. */
export class InMemoryUow implements UnitOfWork {
	/** 값이 있으면 `run` 자체가 그 오류로 거절한다(연결 획득 실패 같은 경우). */
	runError: Error | undefined;
	/** `run` 이 받은 `opts.name` 을 호출 순서대로 쌓는다(지표 레이블 조립 시험용). */
	readonly names: (string | undefined)[] = [];

	async run<T, E extends AppError>(
		fn: (tx: TxContext) => Promise<Result<T, E>>,
		opts?: { readonly name?: string },
	) {
		this.names.push(opts?.name);
		if (this.runError !== undefined) {
			throw this.runError;
		}
		// 가짜 저장소는 tx 를 읽지 않는다.
		const tx = { db: null, now: new Date(0) } as unknown as TxContext;
		return fn(tx);
	}
}
