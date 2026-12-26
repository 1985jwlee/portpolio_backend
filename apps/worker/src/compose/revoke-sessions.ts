// 세션 폐기 CLI(S2-6) — 인자 해석·실행·운영 조립. 조립 코드라 @pf/identity 를 임포트할 수 있다(B13).

import { createInterface } from "node:readline";
import {
	exitCodeFor,
	FileBackedEnvSource,
	loadConfig,
	ProcessEnvSource,
} from "@pf/config";
import { createDbPool, type DbPool, PostgresUnitOfWork } from "@pf/db";
import { PostgresAuditWriter } from "@pf/events/adapter/postgres/audit-writer";
import { type RevokeScope, RevokeSessions } from "@pf/identity";
import { PgSessionRepository } from "@pf/identity/adapter/postgres/session-repository";
import { NoopFaults, SystemClock, UuidV7Generator } from "@pf/infra";
import {
	type IdGenerator,
	Result,
	TransientError,
	ValidationError,
} from "@pf/kernel";
import { isUuid } from "@pf/protocol";
import { EXIT_USAGE } from "../cli/exit-codes.ts";
import type { CliCommand } from "../cli/run-cli.ts";
import { workerSchema } from "../config.ts";
import { runWriteLockCommand, WRITE_LOCK_USAGE } from "./write-lock.ts";

const EXIT_OK = 0;
const EXIT_FAILED = 1;
const EXIT_CONFIG = 78;
const POOL_CLOSE_TIMEOUT_MS = 5_000;
/** `--all` 을 `--yes` 없이 돌릴 때 그대로 입력해야 하는 문구. */
const CONFIRM_PHRASE = "revoke all";
const USAGE =
	"사용법: admin revoke-sessions (--all | --user <uuid> | --session <uuid>) [--dry-run] [--yes]";

export type RevokeCliOptions = {
	readonly scope: RevokeScope;
	readonly dryRun: boolean;
	readonly yes: boolean;
};

export type RevokeSessionsCliDeps = {
	readonly revoke: Pick<RevokeSessions, "execute">;
	/** traceId 의 출처. */
	readonly ids: IdGenerator;
	/** --all 확인 문구(F10 §13.1). */
	readonly confirm: () => Promise<boolean>;
};

// 잘못 넣은 값은 메시지에 되풀이하지 않는다 — 토큰처럼 붙여 넣으면 안 되는 것이 섞일 수 있다.
function invalid(message: string): Result<never, ValidationError> {
	return Result.err(new ValidationError({ message }));
}

export function parseRevokeSessionsArgs(
	args: readonly string[],
): Result<RevokeCliOptions, ValidationError> {
	let scope: RevokeScope | undefined;
	let dryRun = false;
	let yes = false;
	const rest = [...args];
	for (let arg = rest.shift(); arg !== undefined; arg = rest.shift()) {
		switch (arg) {
			case "--dry-run":
				dryRun = true;
				break;
			case "--yes":
				yes = true;
				break;
			case "--all":
			case "--user":
			case "--session": {
				if (scope !== undefined) {
					return invalid("범위는 하나만 줄 수 있다");
				}
				if (arg === "--all") {
					scope = { kind: "all" };
					break;
				}
				const id = rest.shift();
				if (id === undefined || !isUuid(id)) {
					return invalid(`${arg} 뒤에는 UUID 가 있어야 한다`);
				}
				// 감사 target_id 는 text 열이라 입력 글자가 그대로 남는다 — DB 가 내는 소문자 표기로 맞춘다.
				const normalized = id.toLowerCase();
				scope =
					arg === "--user"
						? { kind: "user", userId: normalized }
						: { kind: "session", sessionId: normalized };
				break;
			}
			default:
				return invalid("모르는 인자가 있다");
		}
	}
	if (scope === undefined) {
		return invalid("--all, --user, --session 중 하나가 있어야 한다");
	}
	return Result.ok({ scope, dryRun, yes });
}

export async function runRevokeSessions(
	options: RevokeCliOptions,
	deps: RevokeSessionsCliDeps,
	write: (line: string) => void,
): Promise<number> {
	const { scope, dryRun, yes } = options;
	// dry-run 은 바꾸는 것이 없어 확인하지 않는다.
	if (scope.kind === "all" && !yes && !dryRun && !(await deps.confirm())) {
		write("중단했다. 아무것도 폐기하지 않았다.");
		return EXIT_FAILED;
	}
	const traceId = deps.ids.next();
	const result = await deps.revoke.execute(undefined, {
		scope,
		dryRun,
		traceId,
	});
	if (!result.ok) {
		// 원문 오류·접속 주소는 내지 않는다 — 코드만 낸다.
		write(`실패: ${result.error.code} (traceId ${traceId})`);
		if (result.error instanceof TransientError) {
			// 커밋 도중 연결이 끊겨도 TransientError 다 — 롤백됐다고 단정할 수 없다.
			write(
				"폐기됐는지 확인하지 못했다. 다시 실행하라. 0건이면 앞 실행에서 이미 폐기됐을 수 있으니 두 traceId 를 모두 적어 둔다.",
			);
		}
		return EXIT_FAILED;
	}
	const { count } = result.value;
	write(
		`${dryRun ? "폐기 대상(dry-run)" : "폐기"} ${count}건 (범위 ${scope.kind}, traceId ${traceId})`,
	);
	if (count === 0) {
		write("대상이 없었다.");
	}
	return EXIT_OK;
}

/** 표준 입력 한 줄이 확인 문구와 같을 때만 참 — 입력이 끝났거나 비어 있으면 거짓이다. */
async function confirmFromStdin(
	prompt: (line: string) => void,
): Promise<boolean> {
	prompt(`모든 세션을 폐기한다. 계속하려면 "${CONFIRM_PHRASE}" 을 입력하라.`);
	const input = createInterface({ input: process.stdin });
	try {
		for await (const line of input) {
			return line === CONFIRM_PHRASE;
		}
		return false;
	} finally {
		input.close();
	}
}

/** 설정을 읽고 운영 구현을 꽂아 한 번 돌린다. 로거는 만들지 않는다 — 표준 출력에 JSON 로그가 섞인다. */
async function revokeWithDatabase(
	options: RevokeCliOptions,
	write: (line: string) => void,
	writeError: (line: string) => void,
): Promise<number> {
	const loaded = loadConfig(
		workerSchema,
		new FileBackedEnvSource(new ProcessEnvSource()),
	);
	if (!loaded.ok) {
		writeError(`worker: 설정 오류 ${JSON.stringify(loaded.error.details)}`);
		return exitCodeFor(loaded.error);
	}
	const clock = new SystemClock();
	let pool: DbPool;
	try {
		pool = createDbPool({ url: loaded.value.config.DATABASE_URL.reveal() });
	} catch {
		// 지원하지 않는 스킴 등 — 원문 오류는 접속 주소를 담을 수 있어 내지 않는다.
		writeError("worker: 설정 오류 — DATABASE_URL 을 해석할 수 없다");
		return EXIT_CONFIG;
	}
	try {
		const revoke = new RevokeSessions({
			uow: new PostgresUnitOfWork(pool, clock),
			sessions: new PgSessionRepository(pool.read),
			audit: new PostgresAuditWriter(new NoopFaults()),
		});
		return await runRevokeSessions(
			options,
			{
				revoke,
				ids: new UuidV7Generator(),
				confirm: () => confirmFromStdin(writeError),
			},
			write,
		);
	} finally {
		await pool.close(POOL_CLOSE_TIMEOUT_MS);
	}
}

export function createAdminCommand(): CliCommand {
	return {
		name: "admin",
		summary: "운영자 명령 (revoke-sessions, write-lock)",
		run: async (args, write, writeError) => {
			const [action, ...rest] = args;
			if (action === "write-lock") {
				return runWriteLockCommand(rest, write, writeError);
			}
			if (action !== "revoke-sessions") {
				writeError(USAGE);
				writeError(WRITE_LOCK_USAGE);
				return EXIT_USAGE;
			}
			// 인자 오류는 설정을 읽기 전에 끝낸다.
			const options = parseRevokeSessionsArgs(rest);
			if (!options.ok) {
				writeError(`${options.error.message}. ${USAGE}`);
				return EXIT_USAGE;
			}
			return revokeWithDatabase(options.value, write, writeError);
		},
	};
}
