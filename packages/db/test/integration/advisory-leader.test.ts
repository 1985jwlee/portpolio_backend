// 리더 선출(L3) — 둘 중 하나만 리더이고, 리더의 연결이 끊기면 다른 쪽이 인계한다.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createAdvisoryLeader, createDbPool } from "../../src/index.ts";
import { freshDatabase } from "./support.ts";

let db: Awaited<ReturnType<typeof freshDatabase>>;

beforeAll(async () => {
	db = await freshDatabase();
}, 60_000);
afterAll(() => db.drop());

describe("createAdvisoryLeader", () => {
	test("하나만 리더이고, 풀면 다른 쪽이 얻는다", async () => {
		const pools = [
			createDbPool({ url: db.url }),
			createDbPool({ url: db.url }),
		] as const;
		const a = createAdvisoryLeader(pools[0], "leader-release");
		const b = createAdvisoryLeader(pools[1], "leader-release");

		expect(await a.tryLead()).toBe(true);
		expect(await a.tryLead()).toBe(true);
		expect(await b.tryLead()).toBe(false);
		await a.release();
		expect(await b.tryLead()).toBe(true);

		await b.release();
		await Promise.all(pools.map((pool) => pool.close(5_000)));
	});

	test("리더의 연결이 끊기면 다른 쪽이 인계하고 끊긴 쪽은 리더라고 하지 않는다", async () => {
		const pools = [
			createDbPool({ url: db.url }),
			createDbPool({ url: db.url }),
		] as const;
		const a = createAdvisoryLeader(pools[0], "leader-kill");
		const b = createAdvisoryLeader(pools[1], "leader-kill");
		const admin = new Bun.SQL(db.url);
		expect(await a.tryLead()).toBe(true);

		await admin`
			select pg_terminate_backend(pid, 5000) from pg_locks
			where locktype = 'advisory' and database = (select oid from pg_database where datname = current_database())`;

		expect(await b.tryLead()).toBe(true);
		expect(await a.tryLead()).toBe(false);
		// 다음 호출은 새로 예약한다 — 끊긴 뒤에도 인계받을 수 있어야 한다.
		await b.release();
		expect(await a.tryLead()).toBe(true);

		await a.release();
		await admin.close();
		await Promise.all(pools.map((pool) => pool.close(5_000)));
	}, 30_000);
});
