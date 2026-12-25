// worker(L2) — healthz 라우트·명령 프레임·설정·기동 실패. DB 가 살아 있을 때의 healthz 200 은 integration/worker-health.test.ts(L3)다.
// 앱의 비조립 코드(시험 포함)는 모듈 구현을 임포트할 수 없어(B13) 헬스 단위 시험은 modules/observability/test 가 맡는다.
import { describe, expect, test } from "bun:test";
import {
	exitCodeFor,
	loadConfig,
	MapEnvSource,
	SecretString,
} from "@pf/config";
import {
	EXIT_CODES,
	exitCodeOf,
	JobLoopComponent,
	NoopFaults,
} from "@pf/infra";
import { createCommands, EXIT_USAGE, runCli } from "../src/cli/run-cli.ts";
import { checkJobs } from "../src/compose/pipeline-health.ts";
import { WorkerRoot } from "../src/compose/root.ts";
import { workerSchema } from "../src/config.ts";

const TRACE = "00000000-0000-7000-8000-000000000001";
const URL_WITH_SECRET = "postgres://u:SENTINEL-PW@127.0.0.1:1/none";

function makeRoot(lines: Record<string, unknown>[] = []) {
	return new WorkerRoot({
		config: {
			APP_ENV: "test",
			LOG_LEVEL: "debug",
			DATABASE_URL: new SecretString(URL_WITH_SECRET),
			WORKER_PORT: 0,
			LEASE_SECONDS: 30,
			HANDLER_TIMEOUT_SECONDS: 10,
			REAPER_INTERVAL_SECONDS: 10,
			RETRY_BASE_SECONDS: 1,
			RETRY_FACTOR: 2,
			RETRY_CAP_SECONDS: 300,
			MAX_ATTEMPTS: 8,
			CLAIM_BATCH_SIZE: 50,
		},
		clock: { now: () => new Date("2026-11-26T00:00:00.000Z") },
		ids: { next: () => TRACE },
		faults: new NoopFaults(),
		sink: { write: (line) => lines.push(JSON.parse(line)) },
	});
}

const request = (path: string, method = "GET") =>
	new Request(`http://localhost${path}`, { method });

describe("worker 라우트", () => {
	test("DB 가 닿지 않으면 /healthz 는 503 이고 본문에 접속 주소·비밀이 없다", async () => {
		const response = await makeRoot().handle(request("/healthz"));
		expect(response.status).toBe(503);
		const text = JSON.stringify(await response.json());
		expect(text).toContain('"db"');
		expect(text).not.toContain("SENTINEL-PW");
		expect(text).not.toContain("postgres://");
	});

	test("그 밖의 경로·메서드는 공용 봉투의 404 이고 /readyz 는 없다", async () => {
		const root = makeRoot();
		for (const [path, method] of [
			["/readyz", "GET"],
			["/healthz", "POST"],
			["/", "GET"],
		] as const) {
			const response = await root.handle(request(path, method));
			expect(response.status).toBe(404);
			expect(await response.json()).toEqual({
				error: { code: "not_found", message: "Not Found", traceId: TRACE },
			});
		}
	});
});

describe("worker 요청 로그", () => {
	test("route 는 /healthz 이거나 unmatched 이고 실제 경로는 남지 않는다", async () => {
		const lines: Record<string, unknown>[] = [];
		const root = makeRoot(lines);
		await root.handle(request("/healthz"));
		await root.handle(request("/SENTINEL-PATH"));
		expect(lines.map((line) => [line.status, line.route])).toEqual([
			[503, "/healthz"],
			[404, "unmatched"],
		]);
		expect(JSON.stringify(lines)).not.toContain("SENTINEL-PATH");
	});
});

describe("worker 명령 프레임", () => {
	async function run(argv: string[], commands = createCommands()) {
		const out: string[] = [];
		const err: string[] = [];
		const code = await runCli(
			argv,
			commands,
			(line) => out.push(line),
			(line) => err.push(line),
		);
		return { code, out, err };
	}

	test("help 는 명령 목록을 내고 0 으로 끝난다", async () => {
		const { code, out } = await run(["help"]);
		expect(code).toBe(0);
		expect(out.join("\n")).toContain("help");
	});

	test("모르는 명령은 사용법 오류 2 이고 표준 출력은 비어 있다", async () => {
		const { code, out, err } = await run(["nope"]);
		expect(code).toBe(EXIT_USAGE);
		expect(EXIT_USAGE).toBe(2);
		expect(out).toEqual([]);
		expect(err.join("\n")).toContain("nope");
	});

	test("명령이 없어도 2 다", async () => {
		expect((await run([])).code).toBe(2);
	});

	test("비동기 명령의 종료 코드와 출력을 기다린다 (TD-10 10-3)", async () => {
		const slow = {
			name: "slow",
			summary: "비동기 시험 명령",
			run: async (args: readonly string[], write: (line: string) => void) => {
				await Bun.sleep(5);
				write(`인자 ${args.join(",")}`);
				return 7;
			},
		};
		const { code, out } = await run(["slow", "a", "b"], [slow]);
		expect(code).toBe(7);
		expect(out).toEqual(["인자 a,b"]);
	});
});

describe("worker 설정", () => {
	test("WORKER_PORT 기본값은 3003 이다", () => {
		const loaded = loadConfig(
			workerSchema,
			new MapEnvSource({ DATABASE_URL: "postgres://u:p@h:5432/db" }),
		);
		expect(loaded.ok).toBe(true);
		if (loaded.ok) {
			expect(loaded.value.config.WORKER_PORT).toBe(3003);
		}
	});

	test("DATABASE_URL 이 없으면 종료 코드 78 이다", () => {
		const loaded = loadConfig(workerSchema, new MapEnvSource({}));
		expect(loaded.ok).toBe(false);
		if (!loaded.ok) {
			expect(exitCodeFor(loaded.error)).toBe(78);
		}
	});
});

describe("worker 전달 설정 규칙", () => {
	const load = (extra: Record<string, string>) =>
		loadConfig(
			workerSchema,
			new MapEnvSource({
				DATABASE_URL: "postgres://u:p@h:5432/db",
				...extra,
			}),
		);

	test.each([[{ CLAIM_BATCH_SIZE: "0" }], [{ HANDLER_TIMEOUT_SECONDS: "16" }]])(
		"%j 는 설정 오류(78)다",
		(extra) => {
			const loaded = load(extra);
			expect(loaded.ok).toBe(false);
			if (!loaded.ok) {
				expect(exitCodeFor(loaded.error)).toBe(78);
			}
		},
	);

	test("처리 제한의 두 배가 임대와 같으면 통과한다", () => {
		expect(load({ HANDLER_TIMEOUT_SECONDS: "15" }).ok).toBe(true);
	});
});

describe("worker 작업 정지 검사", () => {
	test("매번 던지는 작업은 기준을 넘기면 실패로 판정한다", async () => {
		let now = 0;
		const job = new JobLoopComponent({
			name: "outbox-dispatcher",
			intervalMs: 1,
			run: async () => {
				throw new Error("boom");
			},
			log: { info: () => undefined, error: () => undefined },
			nowMs: () => now,
		});
		const check = () => checkJobs([{ job, intervalMs: 1_000 }], 30);
		await job.start();
		try {
			now = 30_000;
			await Bun.sleep(10);
			expect(check()).toEqual({ status: "ok" });
			now = 30_001;
			await Bun.sleep(10);
			expect(check()).toEqual({
				status: "fail",
				detail: "stalled: outbox-dispatcher",
			});
		} finally {
			await job.stop(1_000);
		}
	});
});

describe("WorkerRoot 기동 실패", () => {
	test("닿지 않는 DB 면 종료 코드 69 이고 포트를 열지 않는다", async () => {
		const root = makeRoot();
		const thrown = await root.start().catch((error: unknown) => error);
		expect(exitCodeOf(thrown)).toBe(EXIT_CODES.DB_UNAVAILABLE);
		expect(() => root.port).toThrow();
	});
});
