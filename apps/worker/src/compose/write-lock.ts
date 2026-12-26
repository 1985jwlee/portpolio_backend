// 쓰기 잠금 CLI(GB-10) — 인자 해석·실행·운영 조립. 급할 때 쓰고 바로 되돌릴 수 있어 확인 문구를 묻지 않는다.
import {
	exitCodeFor,
	FileBackedEnvSource,
	loadConfig,
	ProcessEnvSource,
} from "@pf/config";
import { createDbPool, type DbPool, PostgresUnitOfWork } from "@pf/db";
import { PostgresAuditWriter } from "@pf/events/adapter/postgres/audit-writer";
import { SetWriteLock } from "@pf/guestbook";
import { PgWriteLockRepository } from "@pf/guestbook/adapter/postgres/write-lock-repository";
import { NoopFaults, SystemClock, UuidV7Generator } from "@pf/infra";
import {
	type IdGenerator,
	Result,
	TransientError,
	ValidationError,
} from "@pf/kernel";
import { EXIT_USAGE } from "../cli/exit-codes.ts";
import { workerSchema } from "../config.ts";

const EXIT_OK = 0;
const EXIT_FAILED = 1;
const EXIT_CONFIG = 78;
const POOL_CLOSE_TIMEOUT_MS = 5_000;
export const WRITE_LOCK_USAGE =
	"사용법: admin write-lock (on [--reason <문구>] | off)";

export type WriteLockCliOptions = {
	readonly locked: boolean;
	readonly reason?: string;
};

export type WriteLockCliDeps = {
	readonly setLock: Pick<SetWriteLock, "execute">;
	/** traceId 의 출처. */
	readonly ids: IdGenerator;
};

function invalid(message: string): Result<never, ValidationError> {
	return Result.err(new ValidationError({ message }));
}

export function parseWriteLockArgs(
	args: readonly string[],
): Result<WriteLockCliOptions, ValidationError> {
	const [state, flag, reason, ...extra] = args;
	if (state !== "on" && state !== "off") {
		return invalid("on 이나 off 가 있어야 한다");
	}
	const locked = state === "on";
	if (flag === undefined) {
		return Result.ok({ locked });
	}
	if (flag !== "--reason" || extra.length > 0) {
		return invalid("모르는 인자가 있다");
	}
	if (!locked) {
		return invalid("--reason 은 on 에만 줄 수 있다");
	}
	if (reason === undefined || reason === "") {
		return invalid("--reason 뒤에는 문구가 있어야 한다");
	}
	return Result.ok({ locked, reason });
}

export async function runWriteLock(
	options: WriteLockCliOptions,
	deps: WriteLockCliDeps,
	write: (line: string) => void,
): Promise<number> {
	const traceId = deps.ids.next();
	const result = await deps.setLock.execute(undefined, { ...options, traceId });
	if (!result.ok) {
		// 원문 오류·접속 주소는 내지 않는다 — 코드만 낸다.
		write(`실패: ${result.error.code} (traceId ${traceId})`);
		if (result.error instanceof TransientError) {
			write("적용됐는지 확인하지 못했다. 같은 명령을 다시 실행하라.");
		}
		return EXIT_FAILED;
	}
	const { locked, version } = result.value;
	write(
		`쓰기 잠금 ${locked ? "켬" : "끔"} (버전 ${version}, traceId ${traceId})`,
	);
	return EXIT_OK;
}

/** 설정을 읽고 운영 구현을 꽂아 한 번 돌린다. 로거는 만들지 않는다 — 표준 출력에 JSON 로그가 섞인다. */
export async function writeLockWithDatabase(
	options: WriteLockCliOptions,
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
	let pool: DbPool;
	try {
		pool = createDbPool({ url: loaded.value.config.DATABASE_URL.reveal() });
	} catch {
		// 지원하지 않는 스킴 등 — 원문 오류는 접속 주소를 담을 수 있어 내지 않는다.
		writeError("worker: 설정 오류 — DATABASE_URL 을 해석할 수 없다");
		return EXIT_CONFIG;
	}
	try {
		const setLock = new SetWriteLock({
			uow: new PostgresUnitOfWork(pool, new SystemClock()),
			locks: new PgWriteLockRepository(pool.read),
			audit: new PostgresAuditWriter(new NoopFaults()),
		});
		return await runWriteLock(
			options,
			{ setLock, ids: new UuidV7Generator() },
			write,
		);
	} finally {
		await pool.close(POOL_CLOSE_TIMEOUT_MS);
	}
}

/** `admin write-lock` 뒤의 인자를 받는다. 인자 오류는 설정을 읽기 전에 끝낸다. */
export async function runWriteLockCommand(
	args: readonly string[],
	write: (line: string) => void,
	writeError: (line: string) => void,
): Promise<number> {
	const options = parseWriteLockArgs(args);
	if (!options.ok) {
		writeError(`${options.error.message}. ${WRITE_LOCK_USAGE}`);
		return EXIT_USAGE;
	}
	return writeLockWithDatabase(options.value, write, writeError);
}
