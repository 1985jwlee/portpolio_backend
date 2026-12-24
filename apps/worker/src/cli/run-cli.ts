// `worker <명령>` 프레임(F16 §11) — 첫 인자로 명령표를 찾는다. 등록된 명령은 `help`·`admin` 이고, 나머지 실명령은 담당 행이 더한다.
// 종료 코드: 0 성공 · 1 실패·중단 · 2 사용법 오류 · 78 설정 오류. `admin revoke-sessions` 는 대상 0건도 0 이다.

import { createAdminCommand } from "../compose/revoke-sessions.ts";
import { EXIT_USAGE } from "./exit-codes.ts";

export { EXIT_USAGE };

// 안내에 싣는 실행 형태 — `bun run worker` 는 .env.dev 를 읽는 개발용 래퍼라 운영 컨테이너에서는 돌지 않는다.
const INVOCATION = "bun apps/worker/src/cli/main.ts";

export type CliCommand = {
	readonly name: string;
	readonly summary: string;
	run(
		args: readonly string[],
		write: (line: string) => void,
		writeError: (line: string) => void,
	): number | Promise<number>;
};

export function createCommands(): readonly CliCommand[] {
	const commands: CliCommand[] = [];
	commands.push({
		name: "help",
		summary: "명령 목록을 보인다",
		run: (_args, write) => {
			write(`사용법: ${INVOCATION} <명령> [옵션]`);
			for (const command of commands) {
				write(`  ${command.name}  ${command.summary}`);
			}
			return 0;
		},
	});
	commands.push(createAdminCommand());
	return commands;
}

/** 명령을 찾아 실행하고(동기·비동기 명령 모두) 종료 코드를 돌려준다. 출력은 `write`(사용법 오류는 `writeError`)로만 낸다. */
export async function runCli(
	argv: readonly string[],
	commands: readonly CliCommand[],
	write: (line: string) => void,
	writeError: (line: string) => void,
): Promise<number> {
	const [name, ...rest] = argv;
	if (name === undefined) {
		writeError(`명령이 없다. 목록은 \`${INVOCATION} help\``);
		return EXIT_USAGE;
	}
	const command = commands.find((candidate) => candidate.name === name);
	if (command === undefined) {
		writeError(`모르는 명령 ${name}. 목록은 \`${INVOCATION} help\``);
		return EXIT_USAGE;
	}
	return await command.run(rest, write, writeError);
}
