// 변이 점검 — run.ts 의 추출기·비교 함수를 일부러 망가뜨린 변이(mutants.json)를 하나씩 `run.mutant.ts` 로 만들어 돌리고, 시작 시 selfCheck 가 막는지 센다.
// 재실행: `bun mutate.ts` (`--save` 를 주면 결과 요약을 results/mutation-<시각>.txt 에도 쓴다). run.ts 는 건드리지 않는다 — 변이는 같은 폴더의 `run.mutant.<pid>.ts` 에만 쓰고 끝나면(시그널 포함) 지운다 — pid 라 동시 실행해도 충돌하지 않는다. `kill -9` 는 지우지 못하므로 `.gitignore` 가 `run.mutant.*.ts` 를 무시한다. 끊긴 뒤에도 자식 변이 프로세스가 `RESULTS_DIR`(임시 디렉토리 `/tmp/dk-mutate-*`)을 다시 만들어 남길 수 있다 — 저장소 밖이다. pid 는 같은 pid 네임스페이스 안에서만 유일하다.
// "막았다" 의 정의: 출력에 `추출기 자체 점검 실패` 가 있고 종료 코드가 1 이다. 문법 오류·예외로 죽은 변이는 막은 것으로 세지 않는다(살아남은 쪽으로 센다).
// 살아남은 변이가 있으면 종료 1 이다. 살아남았다고 곧 "동치 변이" 는 아니다 — 반례를 찾아 selfCheck 케이스를 더하거나, 동치임을 입력으로 보인 뒤에만 그렇게 적는다.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const runFile = join(here, "run.ts");
// 파일명에 pid 를 붙인다 — 같은 폴더에서 mutate.ts 를 둘 이상 동시에 돌려도 서로의 변이 파일을 덮어쓰거나 지우지 않는다(고정 이름이던 시절에는 동시 실행이 거짓 "전부 막힘" 을 냈다).
const mutantFile = join(here, `run.mutant.${process.pid}.ts`);
const save = process.argv.includes("--save");
const source = readFileSync(runFile, "utf8");
const mutants: { name: string; old: string; new: string }[] = JSON.parse(readFileSync(join(here, "mutants.json"), "utf8"));

// 평가 환경: selfCheck 가 통과한 변이는 run.ts 본문까지 가서 drizzle-kit 을 돌리므로 증거가 저장소에 쌓이지 않게 RESULTS_DIR 을 임시 위치로 준다.
const scratch = mkdtempSync(join(tmpdir(), "dk-mutate-"));
// `process.exit()` 는 try 의 finally 를 건너뛴다 — 그래서 정리는 `exit` 이벤트 핸들러와 시그널 핸들러가 맡고, 둘 다 임시 디렉토리와 변이 파일을 모두 지운다.
const cleanup = () => {
	rmSync(mutantFile, { force: true });
	rmSync(scratch, { recursive: true, force: true });
};
for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.on(signal, () => {
		cleanup();
		process.exit(signal === "SIGINT" ? 130 : 143);
	});
}
process.on("exit", cleanup);

async function runOnce(text: string) {
	writeFileSync(mutantFile, text);
	const proc = Bun.spawn([process.execPath, mutantFile], {
		cwd: here,
		env: { ...process.env, RESULTS_DIR: scratch, NODE_BINS: process.env.NODE_BINS ?? "node" },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exit] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	return { out: `${stdout}${stderr}`, exit };
}

const lines: string[] = [];
try {
	// 기준선 — 변이 없는 복사본은 selfCheck 를 통과해야 한다. 아니면 아래 판정이 모두 무의미하다.
	const base = await runOnce(source);
	if (base.out.includes("추출기 자체 점검 실패")) {
		console.error("기준선(변이 없음)이 selfCheck 에서 실패한다 — 변이 판정을 하지 않는다");
		process.exit(2);
	}
	let killed = 0;
	const alive: string[] = [];
	for (const mutant of mutants) {
		const count = source.split(mutant.old).length - 1;
		if (count !== 1) {
			console.error(`변이 "${mutant.name}" 의 대상 문자열이 ${count}번 나온다(1번이어야 한다) — mutants.json 을 run.ts 에 맞게 고친다`);
			process.exit(2);
		}
		const result = await runOnce(source.replace(mutant.old, () => mutant.new));
		const caught = result.out.includes("추출기 자체 점검 실패") && result.exit === 1;
		if (caught) killed++;
		else alive.push(`${mutant.name} (종료 ${result.exit})`);
		lines.push(`${caught ? "막음  " : "살아남음"} ${mutant.name}`);
	}
	lines.push(`\n변이 ${mutants.length}종 중 selfCheck 가 막은 것 ${killed}종, 살아남은 것 ${alive.length}종${alive.length > 0 ? `: ${alive.join(", ")}` : ""}`);
	console.log(lines.join("\n"));
	if (save) {
		const stamp = new Date().toISOString().replace(/[:.]/g, "-");
		mkdirSync(join(here, "results"), { recursive: true });
		const file = join(here, "results", `mutation-${stamp}.txt`);
		writeFileSync(file, `${lines.join("\n")}\n`);
		console.log(`\n결과 저장: ${file}`);
	}
	process.exit(alive.length === 0 ? 0 : 1);
} finally {
	cleanup();
}
