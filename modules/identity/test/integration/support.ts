// identity 통합 시험 기반 — 접속 주소와 관리 역할. 시험 파일이 아니다(이름에 .test 없음).
// 계약: TEST_DATABASE_URL 은 슈퍼유저로 접속하는, 버려도 되는 Postgres 클러스터를 가리킨다.
// 없으면 건너뛰지 않고 실패한다 — 조용히 0건으로 끝나는 것이 가장 나쁜 실패다.

/** roles.json 의 관리 역할과 같은 이름이다. 클러스터 전역이라 만들기만 하고 지우지 않는다. */
export const MANAGED_ROLES = [
	"pf_api_rw",
	"pf_worker_rw",
	"pf_gateway_ro",
] as const;

export function adminUrl(): string {
	const url = process.env.TEST_DATABASE_URL;
	if (url === undefined || url === "") {
		throw new Error(
			"TEST_DATABASE_URL 이 없다 — 통합 시험은 슈퍼유저로 접속하는, 버려도 되는 Postgres 클러스터가 필요하다 (예: postgres://postgres:pw@127.0.0.1:5432/postgres)",
		);
	}
	return url;
}

/** 관리 역할을 없을 때만 만든다. 다른 시험 파일과의 생성 경합(42710)은 이미 있는 것으로 본다. */
export async function ensureManagedRoles(): Promise<void> {
	const admin = new Bun.SQL(adminUrl());
	try {
		for (const role of MANAGED_ROLES) {
			const found = await admin`select 1 from pg_roles where rolname = ${role}`;
			if (found.length > 0) {
				continue;
			}
			try {
				// 역할 이름은 위 상수뿐이라 인용만으로 충분하다(CREATE ROLE 은 바인드를 받지 못한다).
				await admin.unsafe(`create role "${role}" nologin`);
			} catch (error) {
				if (sqlState(error) !== "42710") {
					throw error;
				}
			}
		}
	} finally {
		await admin.close();
	}
}

/** Bun.SQL 오류의 SQLSTATE. 오류가 아니면 문자열로 바꿔 돌려준다. */
export function sqlState(error: unknown): string {
	const errno = error instanceof Error ? Reflect.get(error, "errno") : error;
	return typeof errno === "string" ? errno : String(errno);
}

/**
 * pg_dump 실행 접두 — env `PF_PG_DUMP`(공백으로 나눈 명령 접두), 없으면 PATH 의 `pg_dump`.
 * 셸을 거치지 않고 인자 배열로 실행한다. 원본은 `packages/infra/test/integration/support.ts` 이고 같은 동작이다(시험 지원이라 패키지 사이에 공유하지 않는다).
 */
export function pgDumpCommand(): string[] {
	const configured = process.env.PF_PG_DUMP;
	if (configured === undefined || configured.trim() === "") {
		return ["pg_dump"];
	}
	return configured.trim().split(/\s+/);
}

/**
 * 한 스키마를 pg_dump 해 표준 출력 전체를 돌려준다(스키마 + 데이터, 평문 SQL).
 * 실행할 수 없거나 종료 코드가 0 이 아니면 던진다 — 건너뛰면 "원문 없음" 이 거짓 초록이 된다.
 */
export async function dumpSchema(
	databaseUrl: string,
	schema: string,
): Promise<string> {
	const command = [
		...pgDumpCommand(),
		`--schema=${schema}`,
		`--dbname=${databaseUrl}`,
	];
	let proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
	try {
		proc = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
	} catch (error) {
		throw new Error(
			`pg_dump 를 실행하지 못했다 — PATH 에 pg_dump 가 없거나 env PF_PG_DUMP 가 틀렸다 (실행 접두: ${pgDumpCommand().join(" ")})`,
			{ cause: error },
		);
	}
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (exitCode !== 0) {
		throw new Error(
			`pg_dump 가 종료 코드 ${exitCode} 로 실패했다 (env PF_PG_DUMP 를 확인): ${stderr.trim()}`,
		);
	}
	return stdout;
}
