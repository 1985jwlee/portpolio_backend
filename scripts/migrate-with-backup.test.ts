// 백업 뒤에만 migrate 하는 스크립트 시험(L2) — docker·age·stat 을 가짜로 두고 "언제 migrate 를 부르는가" 를 잰다.
// 실제 pg_dump·age 왕복과 서버의 rootless Docker 는 여기서 보지 않는다(배포 런북 5절의 복원 확인이 본다).
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(
	new URL("../infra/scripts/migrate-with-backup.sh", import.meta.url),
);
const DUMP = "exec -T postgres pg_dump";
const MIGRATE = "run --rm migrate";
const ENV_FILE = "BACKUP_AGE_RECIPIENT=age1example\nBACKUP_DIR=backup\n";

const FAKE_DOCKER = `#!/bin/sh
echo "$*" >> "$DOCKER_LOG"
case "$*" in
	info*) echo /data-root ;;
	*pg_dump*) echo "dump"; exit "$DUMP_EXIT" ;;
esac
`;
// 실제 age 처럼 입력이 끊겨도 0 으로 끝난다 — 덤프 실패를 잡는 것은 pipefail 뿐이다.
const FAKE_AGE = `#!/bin/sh
echo "age-encryption.org/v1 $*"
cat > /dev/null
exit "$AGE_EXIT"
`;
const FAKE_STAT = `#!/bin/sh
for path; do :; done
case "$path" in
	/data-root) echo 1 ;;
	*) echo "$BACKUP_DEVICE" ;;
esac
`;

let work: string;

beforeEach(async () => {
	work = await mkdtemp(join(tmpdir(), "pf-migrate-backup-"));
	for (const [name, body] of [
		["docker", FAKE_DOCKER],
		["age", FAKE_AGE],
		["stat", FAKE_STAT],
	] as const) {
		await Bun.write(join(work, "bin", name), body);
		await chmod(join(work, "bin", name), 0o755);
	}
	await Bun.write(join(work, ".env"), ENV_FILE);
	await Bun.write(join(work, "docker.log"), "");
	await mkdir(join(work, "backup"));
});

afterEach(async () => {
	await rm(work, { recursive: true, force: true });
});

async function run(
	options: {
		args?: string[];
		dumpExit?: number;
		ageExit?: number;
		device?: number;
	} = {},
) {
	const proc = Bun.spawn(["bash", SCRIPT, ...(options.args ?? [])], {
		cwd: work,
		env: {
			PATH: `${join(work, "bin")}:${process.env.PATH ?? ""}`,
			DOCKER_LOG: join(work, "docker.log"),
			DUMP_EXIT: String(options.dumpExit ?? 0),
			AGE_EXIT: String(options.ageExit ?? 0),
			BACKUP_DEVICE: String(options.device ?? 2),
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stderr, code] = await Promise.all([
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	const calls = await Bun.file(join(work, "docker.log")).text();
	const saved = await readdir(join(work, "backup", "pre-migrate")).catch(
		(): string[] => [],
	);
	return { code, stderr, calls, saved: saved.sort() };
}

describe("migrate-with-backup.sh", () => {
	test("백업을 남긴 뒤 migrate 를 부른다", async () => {
		const result = await run();
		expect(result.stderr).toBe("");
		expect(result.code).toBe(0);
		expect(result.calls.indexOf(DUMP)).toBeGreaterThan(-1);
		expect(result.calls.indexOf(MIGRATE)).toBeGreaterThan(
			result.calls.indexOf(DUMP),
		);
		expect(result.saved).toHaveLength(2);
		const [file, sum] = result.saved;
		expect(file).toMatch(/^pf-\d{8}T\d{6}Z\.dump\.age$/);
		expect(sum).toBe(`${file}.sha256`);
		expect(
			await Bun.file(join(work, "backup", "pre-migrate", `${file}`)).text(),
		).toBe("age-encryption.org/v1 -r age1example\n");
	});

	test("--backup-only 는 백업만 한다", async () => {
		const result = await run({ args: ["--backup-only"] });
		expect(result.code).toBe(0);
		expect(result.saved).toHaveLength(2);
		expect(result.calls).not.toContain(MIGRATE);
	});

	const failures: ReadonlyArray<
		readonly [string, Parameters<typeof run>[0], string]
	> = [
		["덤프가 실패하면", { dumpExit: 1 }, "백업에 실패했다"],
		["암호화가 실패하면", { ageExit: 1 }, "백업에 실패했다"],
		["DB 와 같은 디스크면", { device: 1 }, "같은 디스크다"],
		["모르는 인자면", { args: ["--force"] }, "모르는 인자"],
	];
	for (const [name, options, message] of failures) {
		test(`${name} migrate 하지 않고 파일도 남기지 않는다`, async () => {
			const result = await run(options);
			expect(result.code).toBe(1);
			expect(result.stderr).toContain(message);
			expect(result.calls).not.toContain(MIGRATE);
			expect(result.saved).toEqual([]);
		});
	}

	test(".env 값을 감싼 따옴표는 값에 넣지 않는다", async () => {
		await Bun.write(
			join(work, ".env"),
			"BACKUP_AGE_RECIPIENT=\"age1example\" # 공개키\nBACKUP_DIR='backup'\n",
		);
		const quoted = await run();
		expect(quoted.stderr).toBe("");
		const [file] = quoted.saved;
		expect(
			await Bun.file(join(work, "backup", "pre-migrate", `${file}`)).text(),
		).toBe("age-encryption.org/v1 -r age1example\n");
	});

	test(".env 값의 줄 끝 주석은 값에 넣지 않는다", async () => {
		await Bun.write(
			join(work, ".env"),
			"BACKUP_AGE_RECIPIENT=age1example # 공개키\nBACKUP_DIR=backup  # 폴더\n",
		);
		expect((await run()).stderr).toBe("");
	});

	test(".env 는 export·콜론·구분자 주변 공백 표기도 읽는다", async () => {
		await Bun.write(
			join(work, ".env"),
			"export BACKUP_AGE_RECIPIENT = age1example\nBACKUP_DIR: backup\n",
		);
		const result = await run();
		expect(result.stderr).toBe("");
		const [file] = result.saved;
		expect(
			await Bun.file(join(work, "backup", "pre-migrate", `${file}`)).text(),
		).toBe("age-encryption.org/v1 -r age1example\n");
	});

	test("공개키가 비어 있으면 docker 를 부르기 전에 멈춘다", async () => {
		await Bun.write(join(work, ".env"), "BACKUP_DIR=backup\n");
		const result = await run();
		expect(result.code).toBe(1);
		expect(result.stderr).toContain("BACKUP_AGE_RECIPIENT");
		expect(result.calls).toBe("");
	});

	test("백업 폴더가 없으면 만들지 않고 멈춘다", async () => {
		await rm(join(work, "backup"), { recursive: true });
		const result = await run();
		expect(result.code).toBe(1);
		expect(result.stderr).toContain("폴더가 없다");
		expect(result.calls).toBe("");
	});
});
