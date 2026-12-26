// 끝에서 끝까지(L3) — api 가 글을 받고, 운영과 같은 진입점 `bun apps/worker/src/main.ts` 가 전달해 목록에 올리는지 본다.
// api 는 ApiHarness 로 프로세스 안에서 띄우고, worker 만 실제 프로세스로 띄운다(앱 시험은 모듈 구현을 임포트할 수 없다, B13).
// worker 는 `pf_worker_rw` 로그인으로 돈다. 시험 DB 의 기본 역할(api)이 모든 연결에 걸리므로 이 로그인에 역할을 따로 건다.
import {
	afterAll,
	beforeAll,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import { fileURLToPath } from "node:url";
import { ApiHarness } from "../support/api-harness.ts";
import { adminUrl, ensureManagedRoles } from "./support.ts";

const SETUP_TIMEOUT_MS = 60_000;
const TEST_TIMEOUT_MS = 60_000;
// 목록에 올라오기까지의 상한 — worker 의 디스패처·러너가 1초 간격이라 여유를 크게 둔다.
const DELIVERY_TIMEOUT_MS = 30_000;
// 정지 상한 — worker 의 grace 는 25초이고 그보다 길게 기다리면 정지가 안 된 것이다.
const STOP_TIMEOUT_MS = 35_000;
const POLL_MS = 100;
const ORIGIN = "http://localhost:8080";
const STEPS = ["written", "outboxed", "dispatched", "received", "processed"];
/** 단계 기록의 한 행 — 본문·이름이 없어야 하는 열만 적는다. */
type TraceRow = { step: string; detail: string; owner_key: string | null };
const WORKER_MAIN = fileURLToPath(
	new URL("../../../worker/src/main.ts", import.meta.url),
);
const ROLES_JSON = new URL(
	"../../../../packages/db/roles.json",
	import.meta.url,
);
const migrations = (module: string) => ({
	name: module,
	folder: fileURLToPath(
		new URL(`../../../../modules/${module}/migrations`, import.meta.url),
	),
});

setDefaultTimeout(TEST_TIMEOUT_MS);

// 마이그레이션 뒤에 "이 DB 의 새 연결은 api 역할" 을 걸고 그다음에 앱을 띄운다(entries 시험과 같다).
const harness = new ApiHarness(adminUrl(), async (created) => {
	const roles: unknown = JSON.parse(await Bun.file(ROLES_JSON).text());
	await created.migrate({
		modules: ["events", "guestbook", "identity"].map(migrations),
		roles,
	});
	const owner = new Bun.SQL(created.db.url());
	const rows = await owner`select current_database() as name`;
	await owner.unsafe(
		`alter database "${rows[0]?.name}" set role = 'pf_api_rw'`,
	);
	await owner.close();
});

/** 운영처럼 `pf_worker_rw` 권한만 가진 로그인 역할을 만든다 — 시험이 끝나면 `drop` 한다(worker 시험 지원과 같은 동작). */
async function createWorkerLogin(
	dbUrl: string,
): Promise<{ url: string; drop(): Promise<void> }> {
	const name = `pf_it_worker_${crypto.randomUUID().replaceAll("-", "")}`;
	const admin = new Bun.SQL(adminUrl());
	try {
		// 이름과 비밀번호는 위에서 만든 값과 상수뿐이다(CREATE ROLE 은 바인드를 받지 못한다).
		await admin.unsafe(
			`create role "${name}" login password 'it' in role pf_worker_rw`,
		);
		// 시험 DB 의 기본 역할(`set role = pf_api_rw`)이 이 연결에도 걸린다. 덮지 않으면 "pf_api_rw 로 바꿀 권한이 없다" 경고가 나고
		// 연결은 로그인 역할로 남는다. 로그인마다 역할을 따로 걸어 운영처럼 `pf_worker_rw` 로 돌게 한다.
		await admin.unsafe(`alter role "${name}" set role = 'pf_worker_rw'`);
	} finally {
		await admin.close();
	}
	const url = new URL(dbUrl);
	url.username = name;
	url.password = "it";
	return {
		url: url.toString(),
		drop: async () => {
			const cleanup = new Bun.SQL(adminUrl());
			try {
				await cleanup.unsafe(`drop role "${name}"`);
			} finally {
				await cleanup.close();
			}
		},
	};
}

let sql: Bun.SQL;
let login: Awaited<ReturnType<typeof createWorkerLogin>>;
let worker: Bun.Subprocess<"ignore", "pipe", "pipe"> | undefined;
let workerStdout: Promise<string> | undefined;
let workerStderr: Promise<string> | undefined;

beforeAll(async () => {
	await ensureManagedRoles();
	await harness.setup();
	sql = new Bun.SQL(harness.db.url());
	login = await createWorkerLogin(harness.db.url());
	startWorker();
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
	if (worker !== undefined && worker.exitCode === null) {
		worker.kill();
		await worker.exited;
	}
	await sql?.close();
	await harness.teardown();
	await login?.drop();
});

/** 빈 포트를 하나 얻는다. 잡았던 소켓을 바로 닫으므로 아주 드물게 충돌할 수 있다. */
function freePort(): number {
	const probe = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: () => new Response(""),
	});
	const port = probe.port;
	probe.stop(true);
	if (port === undefined) {
		throw new Error("빈 포트를 얻지 못했다");
	}
	return port;
}

/** 운영과 같은 진입점을 시험 DB 주소와 빈 포트로 띄운다. 출력은 끝날 때까지 모은다(파이프가 차면 멈추므로). */
function startWorker(): void {
	worker = Bun.spawn([process.execPath, WORKER_MAIN], {
		cwd: fileURLToPath(new URL("../../../../", import.meta.url)),
		env: {
			...process.env,
			APP_ENV: "test",
			LOG_LEVEL: "info",
			DATABASE_URL: login.url,
			WORKER_PORT: String(freePort()),
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	workerStdout = new Response(worker.stdout).text();
	workerStderr = new Response(worker.stderr).text();
}

/** worker 가 일찍 끝났으면 그 출력을 붙여 바로 실패한다 — 목록 대기만 하다 시간을 허비하지 않게. */
async function assertWorkerRunning(): Promise<void> {
	if (worker !== undefined && worker.exitCode !== null) {
		throw new Error(
			`worker 가 일찍 끝났다(코드 ${worker.exitCode}): ${await workerStderr}`,
		);
	}
}

async function until(label: string, condition: () => Promise<boolean>) {
	const deadline = Date.now() + DELIVERY_TIMEOUT_MS;
	while (!(await condition())) {
		await assertWorkerRunning();
		if (Date.now() > deadline) {
			throw new Error(`대기 초과(${DELIVERY_TIMEOUT_MS}ms): ${label}`);
		}
		await Bun.sleep(POLL_MS);
	}
}

/** 슈퍼유저로 한 덩어리를 돌린다 — 풀의 어느 연결이 잡히든 역할을 벗는다. */
async function admin<T>(work: (db: Bun.SQL) => Promise<T>): Promise<T> {
	return sql.begin(async (tx) => {
		await tx`set local role none`;
		return work(tx);
	}) as Promise<T>;
}

async function session(): Promise<string> {
	const response = await harness.request(
		new Request("http://localhost/api/me"),
	);
	return (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

function post(cookie: string, body: string): Promise<Response> {
	return harness.request(
		new Request("http://localhost/api/entries", {
			method: "POST",
			headers: {
				origin: ORIGIN,
				"content-type": "application/json",
				"idempotency-key": crypto.randomUUID(),
				cookie,
			},
			body: JSON.stringify({ body }),
		}),
	);
}

async function listIds(): Promise<string[]> {
	const response = await harness.request(
		new Request("http://localhost/api/entries?limit=50"),
	);
	const page = (await response.json()) as { items: { id: string }[] };
	return page.items.map((item) => item.id);
}

describe("끝에서 끝까지", () => {
	test("글을 쓰면 worker 가 목록에 올리고, 그 추적의 단계가 순서대로 남는다", async () => {
		const cookie = await session();
		// 본문은 고유한 표식이라 단계 기록에 새어 들어갔는지 찾을 수 있다.
		const marker = `끝에서끝까지-${crypto.randomUUID()}`;
		const response = await post(cookie, marker);
		expect(response.status).toBe(201);
		const { entry, traceId } = (await response.json()) as {
			entry: { id: string; displayName: string };
			traceId: string;
		};

		await until("목록에 글이 올라온다", async () =>
			(await listIds()).includes(entry.id),
		);

		const rows: TraceRow[] = await admin(
			(db) =>
				db`select step, detail::text as detail, owner_key
					from events.trace_step where trace_id = ${traceId} order by id`,
		);
		expect(rows.map((row) => row.step)).toEqual(STEPS);
		// 단계 기록에는 본문도 표시 이름도 없어야 한다(추적은 관찰용이지 내용 저장소가 아니다).
		const leaked = JSON.stringify(rows);
		expect(leaked).not.toContain(marker);
		expect(leaked).not.toContain(entry.displayName);
	});
});

describe("종료 신호", () => {
	// Windows 는 자식에게 SIGTERM 을 전달하지 못한다(child.kill 은 바로 끝나 종료 코드 143). 그래서 이 확인은 POSIX 에서만 돈다.
	test.skipIf(process.platform === "win32")(
		"SIGTERM 을 받으면 진행 중인 것을 기다린 뒤 종료 코드 0 으로 끝난다",
		async () => {
			if (worker === undefined) {
				throw new Error("worker 가 떠 있지 않다");
			}
			const proc = worker;
			proc.kill("SIGTERM");
			const code = await Promise.race([
				proc.exited,
				Bun.sleep(STOP_TIMEOUT_MS).then(() => {
					throw new Error(`worker 정지 대기 초과(${STOP_TIMEOUT_MS}ms)`);
				}),
			]);
			expect(code).toBe(0);
			// 정상 정지 경로를 탔는지 로그로 확인한다(예외로 죽은 것과 구분).
			const lines = ((await workerStdout) ?? "").split("\n").flatMap((line) => {
				try {
					return [JSON.parse(line) as Record<string, unknown>];
				} catch {
					return [];
				}
			});
			expect(
				lines.some(
					(line) => line.msg === "shutdown end" && line.outcome === "stopped",
				),
			).toBe(true);
		},
	);
});
