// 가드 시험이 쓰지 않는 포트의 자리 채움 — 부르면 던진다. 로그인·프로필 경로를 타지 않는 시험이 `composeIdentity` 를 지을 때만 쓴다.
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
	"users" | "idempotency" | "github" | "audit" | "limiter"
> {
	return {
		users: unused("users"),
		idempotency: unused("idempotency"),
		github: unused("github"),
		audit: unused("audit"),
		limiter: unused("limiter"),
	};
}
