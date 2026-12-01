// 세션 폐기 CLI(S2-6) — 인자 해석과 실행의 모양. 조립 코드라 @pf/identity 를 임포트할 수 있다(B13).
// 스켈레톤: 본문은 아직 없고 명령표(createCommands)에는 등록하지 않았다. 기존 CliCommand.run 은 동기라 등록 때 타입을 넓혀야 한다.
import type { RevokeScope, RevokeSessions } from "@pf/identity";
import type { IdGenerator, Result, ValidationError } from "@pf/kernel";

export type RevokeCliOptions = {
	readonly scope: RevokeScope;
	readonly dryRun: boolean;
	readonly yes: boolean;
};

export type RevokeSessionsCliDeps = {
	readonly revoke: RevokeSessions;
	/** traceId 의 출처. */
	readonly ids: IdGenerator;
	/** --all 확인 문구(F10 §13.1). */
	readonly confirm: () => Promise<boolean>;
};

export function parseRevokeSessionsArgs(
	_args: readonly string[],
): Result<RevokeCliOptions, ValidationError> {
	throw new Error("not implemented: S2-6 parseRevokeSessionsArgs");
}

export async function runRevokeSessions(
	_options: RevokeCliOptions,
	_deps: RevokeSessionsCliDeps,
	_write: (line: string) => void,
): Promise<number> {
	throw new Error("not implemented: S2-6 runRevokeSessions");
}
