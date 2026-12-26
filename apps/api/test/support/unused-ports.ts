// 가드 시험이 쓰지 않는 포트의 자리 채움 — 부르면 던진다(잠금 상태만 '열림'을 돌려준다). 로그인·프로필 경로를 타지 않는 시험이 `composeIdentity` 를 지을 때만 쓴다.
import type { composeIdentity } from "../../src/compose/identity-routes.ts";

type Input = Parameters<typeof composeIdentity>[0];

function unused<T extends object>(name: string): T {
	return new Proxy({} as T, {
		get: () => () => {
			throw new Error(`${name} 포트는 이 시험에서 쓰이지 않는다`);
		},
	});
}

export function unusedIdentityPorts(): Pick<
	Input,
	"users" | "idempotency" | "github" | "audit" | "limiter" | "writeLockStatus"
> {
	return {
		users: unused("users"),
		idempotency: unused("idempotency"),
		github: unused("github"),
		audit: unused("audit"),
		limiter: unused("limiter"),
		// 잠금이 꺼진 기본값 — /api/me 와 프로필 응답은 지금까지의 모양 그대로다.
		writeLockStatus: async () => ({ writeLocked: false }),
	};
}

/** identity 라우트만 보는 시험이 `createApiApp` 에 꽂는 방명록 자리 — 부르면 던진다. */
export function unusedGuestbook(): never {
	throw new Error("guestbook 라우트는 이 시험에서 쓰이지 않는다");
}
