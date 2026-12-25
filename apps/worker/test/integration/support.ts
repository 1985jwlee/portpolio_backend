// worker 통합 시험 기반 — 접속 주소. 시험 파일이 아니다(이름에 .test 없음).
// 계약: TEST_DATABASE_URL 은 슈퍼유저로 접속하는, 버려도 되는 Postgres 클러스터를 가리킨다.
// 없으면 건너뛰지 않고 실패한다 — 조용히 0건으로 끝나는 것이 가장 나쁜 실패다.

import { fileURLToPath } from "node:url";
import { createDbPool, runMigrations } from "@pf/db";

const ROLES_JSON = new URL(
	"../../../../packages/db/roles.json",
	import.meta.url,
);

export function adminUrl(): string {
	const url = process.env.TEST_DATABASE_URL;
	if (url === undefined || url === "") {
		throw new Error(
			"TEST_DATABASE_URL 이 없다 — 통합 시험은 슈퍼유저로 접속하는, 버려도 되는 Postgres 클러스터가 필요하다 (예: postgres://postgres:pw@127.0.0.1:5432/postgres)",
		);
	}
	return url;
}

const MANAGED_ROLES = ["pf_api_rw", "pf_worker_rw", "pf_gateway_ro"] as const;

/** 마이그레이션이 권한을 줄 관리 역할을 없을 때만 만든다. 다른 시험 파일과의 생성 경합(42710)은 이미 있는 것으로 본다. */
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
				const errno = error instanceof Error && Reflect.get(error, "errno");
				if (errno !== "42710") {
					throw error;
				}
			}
		}
	} finally {
		await admin.close();
	}
}

/** 모듈 마이그레이션과 역할 권한을 시험 DB 에 적용한다. */
export async function migrateWorkerDb(url: string): Promise<void> {
	await ensureManagedRoles();
	const pool = createDbPool({ url });
	try {
		const migrated = await runMigrations(pool, {
			modules: ["events", "guestbook", "identity"].map((name) => ({
				name,
				folder: fileURLToPath(
					new URL(`../../../../modules/${name}/migrations`, import.meta.url),
				),
			})),
			roles: JSON.parse(await Bun.file(ROLES_JSON).text()),
		});
		if (!migrated.ok) {
			throw migrated.error;
		}
	} finally {
		await pool.close(5_000);
	}
}

/** 운영처럼 `pf_worker_rw` 권한만 가진 로그인 역할을 만든다 — 시험이 끝나면 `drop` 한다. */
export async function createWorkerLogin(
	dbUrl: string,
): Promise<{ url: string; drop(): Promise<void> }> {
	const name = `pf_it_worker_${crypto.randomUUID().replaceAll("-", "")}`;
	const admin = new Bun.SQL(adminUrl());
	// 이름과 비밀번호는 위에서 만든 값과 상수뿐이다(CREATE ROLE 은 바인드를 받지 못한다).
	await admin.unsafe(
		`create role "${name}" login password 'it' in role pf_worker_rw`,
	);
	const url = new URL(dbUrl);
	url.username = name;
	url.password = "it";
	return {
		url: url.toString(),
		drop: async () => {
			await admin.unsafe(`drop role "${name}"`);
			await admin.close();
		},
	};
}
