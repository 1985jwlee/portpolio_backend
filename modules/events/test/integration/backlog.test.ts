// 밀림과 dead 읽기(L3, D14).
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { PostgresBacklogReader } from "../../src/adapter/postgres/backlog-reader";
import {
	type Pipeline,
	SETUP_TIMEOUT_MS,
	startPipeline,
} from "./pipeline-harness";

let p: Pipeline;
let backlog: PostgresBacklogReader;

beforeAll(async () => {
	p = await startPipeline();
	backlog = new PostgresBacklogReader(p.pool.read, ["guestbook"]);
}, SETUP_TIMEOUT_MS);
afterAll(() => p.close());
beforeEach(() => p.reset());

const never = () => false;

describe("PostgresBacklogReader", () => {
	test("끝난 행만 있으면 null 이고, 미처리 행의 나이를 outbox·inbox 양쪽에서 잡는다", async () => {
		expect(await backlog.oldestPendingSeconds(p.clock.now())).toBeNull();

		await p.append(p.event(1));
		p.clock.advance(5_000);
		expect(await backlog.oldestPendingSeconds(p.clock.now())).toBe(5);

		await p.dispatcher().runOnce(never);
		p.clock.advance(7_000);
		expect(await backlog.oldestPendingSeconds(p.clock.now())).toBe(7);

		await p.runner().runOnce(never);
		expect(await backlog.oldestPendingSeconds(p.clock.now())).toBeNull();
	});

	// 상태마다 따로 묻으므로 `processing` 만 남은 outbox 와, 두 상태가 섞인 경우를 따로 고정한다.
	test("outbox 의 processing 행도 밀림이고, new 와 함께면 더 오래된 쪽이다", async () => {
		await p.append(p.event(1));
		await p.admin`update events.outbox_event set status = 'processing'`;
		p.clock.advance(5_000);
		expect(await backlog.oldestPendingSeconds(p.clock.now())).toBe(5);

		await p.append(p.event(2));
		p.clock.advance(2_000);
		expect(await backlog.oldestPendingSeconds(p.clock.now())).toBe(7);
	});

	test("dead 는 outbox 와 inbox 를 더해 센다", async () => {
		await p.append(p.event(1));
		await p.dispatcher().runOnce(never);
		await p.append(p.event(2));
		expect(await backlog.deadCount()).toBe(0);

		await p.admin`update events.outbox_event set status = 'dead' where status = 'new'`;
		await p.admin`update guestbook.inbox_message set status = 'dead'`;

		expect(await backlog.deadCount()).toBe(2);
	});
});
