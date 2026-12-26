// inbox 수신과 처리(L3) — 중복 전달의 흡수, 재시도와 dead, 실패한 효과의 롤백.
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { PostgresUnitOfWork, type TxContext } from "@pf/db";
import {
	type EventEnvelope,
	Result,
	TransientError,
	ValidationError,
} from "@pf/kernel";
import { sql } from "drizzle-orm";
import { DispatchOutbox, RunInbox } from "../../src/index";
import {
	CONSUMER,
	MAX_ATTEMPTS,
	type Pipeline,
	SETUP_TIMEOUT_MS,
	startPipeline,
	uuid,
} from "./pipeline-harness";

let p: Pipeline;

beforeAll(async () => {
	p = await startPipeline();
	await p.admin`create table public.effect (id uuid)`;
}, SETUP_TIMEOUT_MS);
afterAll(() => p.close());
beforeEach(async () => {
	await p.reset();
	await p.admin`truncate table public.effect`;
});

const never = () => false;
const apply = async (tx: TxContext, envelope: EventEnvelope) => {
	await tx.db.execute(
		sql`insert into public.effect (id) values (${envelope.id})`,
	);
};
const effects = async () =>
	(await p.admin`select id from public.effect`).length;
const deliver = async () => {
	await p.append(p.event(1));
	await p.dispatcher().runOnce(never);
};

describe("inbox", () => {
	test("같은 봉투를 두 번 받아도 행·received·효과가 하나다", async () => {
		await deliver();
		const [step] =
			await p.admin`select trace_id from events.trace_step limit 1`;
		await p.tx((tx) =>
			p.receiver.receive(
				{
					type: "entry.posted",
					version: 1,
					id: uuid(1),
					occurredAt: p.clock.now(),
					payload: {},
					seq: 1,
					aggregate: { type: "entry", id: uuid(1001), version: 1 },
					traceId: step.trace_id,
					ownerKey: null,
				},
				tx,
			),
		);
		const runner = p.runner(async (tx, envelope) => {
			await apply(tx, envelope);
			return Result.ok(undefined);
		});
		await runner.runOnce(never);
		await runner.runOnce(never);

		expect(await p.rows("guestbook.inbox_message")).toHaveLength(1);
		const received =
			await p.admin`select 1 from events.trace_step where step = 'received'`;
		expect(received.length).toBe(1);
		expect(await effects()).toBe(1);
	});

	test("던지는 핸들러는 7번 재시도 뒤 8번째에 dead 이고 효과는 매번 롤백된다", async () => {
		await deliver();
		const runner = p.runner(async (tx, envelope) => {
			await apply(tx, envelope);
			throw new Error("본문이 든 메시지");
		});

		for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt += 1) {
			await runner.runOnce(never);
			expect((await p.rows("guestbook.inbox_message"))[0]).toEqual({
				status: "received",
				attempts: attempt,
				last_error: "unavailable",
			});
		}
		await runner.runOnce(never);

		expect((await p.rows("guestbook.inbox_message"))[0]?.status).toBe("dead");
		expect(await effects()).toBe(0);
		expect(p.errors).toEqual(["event dead"]);
		// 운영 로그 도구가 `err.code` 를 읽는다(F17 §6.1).
		expect(p.errorFields).toEqual([
			{
				event_id: expect.any(String),
				event_type: expect.any(String),
				"err.code": expect.any(String),
				consumer: expect.any(String),
			},
		]);
	});

	test.each([
		["Err", async () => Result.err(new ValidationError())],
		[
			"던짐",
			async () => {
				throw new ValidationError();
			},
		],
	])("검증 오류(%s)는 바로 dead 다", async (_label, execute) => {
		await deliver();

		await p.runner(execute).runOnce(never);

		expect((await p.rows("guestbook.inbox_message"))[0]).toEqual({
			status: "dead",
			attempts: 1,
			last_error: "validation_failed",
		});
	});

	test("드라이버 오류는 SQLSTATE 만 남기고 다시 시도한다", async () => {
		await deliver();

		await p
			.runner(async (tx) => {
				await tx.db.execute(sql`select ${"본문"}::uuid`);
				return Result.ok(undefined);
			})
			.runOnce(never);

		expect((await p.rows("guestbook.inbox_message"))[0]).toEqual({
			status: "received",
			attempts: 1,
			last_error: "unavailable:22P02",
		});
	});

	test("구독하지 않는 종류는 저장하지 않는다", async () => {
		await p.append({ ...p.event(1), type: "other.event" });

		await p.dispatcher().runOnce(never);

		expect(await p.rows("guestbook.inbox_message")).toEqual([]);
	});
});

describe("처리 트랜잭션의 끝 모양", () => {
	/** 트랜잭션 이름별 끝 모양을 모으는 UoW. */
	const observed = () => {
		const outcomes: [string, string][] = [];
		const uow = new PostgresUnitOfWork(p.pool, p.clock, {
			metrics: {
				finished: (usecase, outcome) => {
					outcomes.push([usecase, outcome]);
				},
				retried: () => {},
			},
		});
		const of = (name: string) =>
			outcomes.filter(([usecase]) => usecase === name).map(([, o]) => o);
		return { uow, of };
	};

	test.each([
		["TransientError", () => new TransientError(), "transient"],
		["드라이버가 아닌 예외", () => new Error("본문"), "transient"],
		["검증 오류", () => new ValidationError(), "domain_error"],
	])(
		"inbox 처리가 %s 를 던지면 끝 모양이 맞다",
		async (_label, thrown, outcome) => {
			await deliver();
			const { uow, of } = observed();

			await new RunInbox({
				...p.settings,
				uow,
				store: p.inbox,
				handler: {
					consumer: CONSUMER,
					execute: async (tx, envelope) => {
						await apply(tx, envelope);
						throw thrown();
					},
				},
			}).runOnce(never);

			expect(of("events.inbox.handle")).toEqual([outcome]);
			expect(await effects()).toBe(0);
			expect((await p.rows("guestbook.inbox_message"))[0]).toEqual(
				outcome === "transient"
					? { status: "received", attempts: 1, last_error: "unavailable" }
					: { status: "dead", attempts: 1, last_error: "validation_failed" },
			);
		},
	);

	test("outbox 전달의 일시 장애도 transient 이고 다시 시도한다", async () => {
		await p.append(p.event(1));
		const { uow, of } = observed();

		await new DispatchOutbox({
			...p.settings,
			uow,
			leader: { tryLead: async () => true },
			store: p.outbox,
			transport: {
				publish: async () => {
					throw new TransientError();
				},
			} as never,
			targets: 1,
		}).runOnce(never);

		expect(of("events.dispatch.deliver")).toEqual(["transient"]);
		expect((await p.rows("events.outbox_event"))[0]).toEqual({
			status: "new",
			attempts: 1,
			last_error: "unavailable",
		});
	});
});
