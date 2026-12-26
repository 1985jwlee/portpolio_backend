// WorkerRoot — worker 의 조립 루트. phase: config(0) → dbPool(10) → http(40) → readiness(50).
// 전달 파이프라인(phase 30)은 풀이 열린 뒤에 조립한다. worker 의 헬스는 `/healthz` 하나이고 DB·작업·밀림 확인을 포함한다(F17 §5.1).
import { summarize } from "@pf/config";
import { ping } from "@pf/db";
import {
	type Component,
	CompositionRoot,
	ConfigComponent,
	DbPoolComponent,
	HttpServerComponent,
	ReadinessComponent,
} from "@pf/infra";
import type { Clock, Faults, IdGenerator } from "@pf/kernel";
import {
	HealthRegistry,
	LogContext,
	Logger,
	type LogSink,
	Redactor,
	RequestLogger,
} from "@pf/observability";
import pkg from "../../package.json" with { type: "json" };
import type { WorkerConfig } from "../config.ts";
import { composePipeline, type Pipeline } from "./pipeline.ts";
import { checkJobs, checkWithin } from "./pipeline-health.ts";
import { createWorkerRoutes, errorResponse } from "./routes.ts";

// healthz 의 DB 확인 한도 — api 의 readyz 와 같은 값이다(F17 §5.1).
const HEALTHZ_DB_TIMEOUT_MS = 500;
// 밀림 임계값의 하한과, 정상 재시도의 최장 시간에 더하는 여유(D14). 기본 설정의 임계값은 127 + 80 + 53 = 260초다.
const BACKLOG_MIN_LIMIT_SECONDS = 180;
const BACKLOG_MARGIN_SECONDS = 53;

// 정상 재시도 중인 행이 밀림으로 잡히지 않게, 재시도 대기 상한의 합과 매 시도의 처리 제한에서 임계값을 구한다.
function backlogLimitSeconds(config: WorkerConfig): number {
	let retryWindow = 0;
	for (let failed = 1; failed < config.MAX_ATTEMPTS; failed += 1) {
		retryWindow += Math.min(
			config.RETRY_CAP_SECONDS,
			config.RETRY_BASE_SECONDS * config.RETRY_FACTOR ** (failed - 1),
		);
	}
	return Math.max(
		BACKLOG_MIN_LIMIT_SECONDS,
		retryWindow +
			config.MAX_ATTEMPTS * config.HANDLER_TIMEOUT_SECONDS +
			BACKLOG_MARGIN_SECONDS,
	);
}

export type WorkerRootOptions = {
	readonly config: WorkerConfig;
	readonly clock: Clock;
	readonly ids: IdGenerator;
	readonly sink: LogSink;
	readonly faults: Faults;
};

export class WorkerRoot extends CompositionRoot {
	readonly log: Logger;
	readonly health: HealthRegistry;
	readonly #options: WorkerRootOptions;
	/** 시험이 풀을 닫아 "DB 중단" 을 재현할 수 있게 연다. */
	readonly dbPool: DbPoolComponent;
	readonly #http: HttpServerComponent;
	readonly #requests: RequestLogger;
	readonly #routes: (request: Request) => Promise<Response>;
	/** 파이프라인 컴포넌트가 시작하기 전에는 없다. */
	#pipeline: Pipeline | undefined;

	constructor(options: WorkerRootOptions) {
		const context = new LogContext();
		const log = new Logger({
			app: "worker",
			level: options.config.LOG_LEVEL,
			clock: options.clock,
			sink: options.sink,
			redactor: new Redactor(),
			context,
		});
		super(log);
		this.#options = options;
		this.log = log;
		this.health = new HealthRegistry(pkg.version);
		this.health.setDraining(true);
		this.dbPool = new DbPoolComponent(options.config.DATABASE_URL.reveal());
		this.health.registerLiveness({
			name: "db",
			critical: true,
			run: async () =>
				(await ping(this.dbPool.pool, HEALTHZ_DB_TIMEOUT_MS)).ok
					? { status: "ok" }
					: { status: "fail", detail: "unreachable" },
		});
		this.#registerPipelineChecks();
		this.#requests = new RequestLogger({
			log,
			context,
			ids: options.ids,
			failureResponse: (traceId) =>
				errorResponse(500, "internal_error", "Internal Server Error", traceId),
		});
		this.#routes = createWorkerRoutes({
			health: this.health,
			requests: this.#requests,
			traceId: () => context.current().traceId ?? options.ids.next(),
		});
		this.#http = new HttpServerComponent({
			port: options.config.WORKER_PORT,
			fetch: (request) => this.handle(request),
		});
	}

	/** 요청 한 건을 처리한다 — 소켓 없이도 부를 수 있다. */
	handle(request: Request): Promise<Response> {
		return this.#requests.handle(request, this.#routes);
	}

	/** 시작 뒤에 열린 포트(`WORKER_PORT` 가 0 이면 운영체제가 고른 값). */
	get port(): number {
		return this.#http.port;
	}

	protected override build(): readonly Component[] {
		return [
			new ConfigComponent(this.log, summarize(this.#options.config)),
			this.dbPool,
			this.#pipelineComponent(),
			this.#http,
			new ReadinessComponent(this.health),
		];
	}

	// 작업이 모두 끝난 뒤(남은 행의 반납 포함) 리더 잠금을 풀고, 그다음에 풀이 닫힌다(phase 10).
	#pipelineComponent(): Component {
		return {
			name: "pipeline",
			phase: 30,
			start: async () => {
				const { config, clock, ids, faults } = this.#options;
				this.#pipeline = composePipeline({
					config,
					pool: this.dbPool.pool,
					clock,
					ids,
					faults,
					log: this.log,
				});
				for (const { job } of this.#pipeline.jobs) {
					await job.start();
				}
			},
			stop: async (deadlineMs) => {
				const pipeline = this.#pipeline;
				if (pipeline === undefined) {
					return;
				}
				await Promise.all(pipeline.jobs.map(({ job }) => job.stop(deadlineMs)));
				await pipeline.release();
			},
		};
	}

	#registerPipelineChecks(): void {
		const { config, clock } = this.#options;
		const backlogLimit = backlogLimitSeconds(config);
		this.health.registerLiveness({
			name: "jobs",
			critical: true,
			run: async () =>
				checkJobs(this.#pipeline?.jobs ?? [], config.LEASE_SECONDS),
		});
		this.health.registerLiveness({
			name: "backlog",
			critical: true,
			run: () =>
				checkWithin(HEALTHZ_DB_TIMEOUT_MS, async () => {
					const age = await this.#pipeline?.backlog.oldestPendingSeconds(
						clock.now(),
					);
					return age != null && age > backlogLimit
						? { status: "fail", detail: `oldest ${Math.floor(age)}s` }
						: { status: "ok" };
				}),
		});
		// 되살리는 명령이 아직 없어 503 으로 두지 않는다.
		this.health.registerLiveness({
			name: "dead",
			critical: false,
			run: () =>
				checkWithin(HEALTHZ_DB_TIMEOUT_MS, async () => {
					const count = (await this.#pipeline?.backlog.deadCount()) ?? 0;
					return count > 0
						? { status: "fail", detail: `${count} dead` }
						: { status: "ok" };
				}),
		});
	}
}
