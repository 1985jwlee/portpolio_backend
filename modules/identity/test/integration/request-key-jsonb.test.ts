// request_key.response_body 의 jsonb 매핑 시험(L3, TD-10 10-12) — 실제 Postgres 위에서 Drizzle 로 객체를 쓰고,
// 행에 JSON 문자열 스칼라가 아니라 객체가 저장되는지 본다. 내장 jsonb 는 이중 직렬화로 문자열을 저장한다(DV-034).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
	createDbPool,
	type DbPool,
	PostgresUnitOfWork,
	runMigrations,
} from "@pf/db";
import { FakeClock, TestDb } from "@pf/testkit";
import { eq } from "drizzle-orm";
import { requestKey } from "../../src/adapter/postgres/schema";
import { captureAppError } from "../../src/usecase/capture-app-error";
import { T0 } from "../support/builders";
import { adminUrl, ensureManagedRoles } from "./support";

const SETUP_TIMEOUT_MS = 60_000;
const IDENTITY_MIGRATIONS = fileURLToPath(
	new URL("../../migrations", import.meta.url),
);
const EVENTS_MIGRATIONS = fileURLToPath(
	new URL("../../../events/migrations", import.meta.url),
);
const GUESTBOOK_MIGRATIONS = fileURLToPath(
	new URL("../../../guestbook/migrations", import.meta.url),
);
const ROLES_JSON = new URL(
	"../../../../packages/db/roles.json",
	import.meta.url,
);

const KEY = "01900000-0000-7000-8000-0000000000c1";
const ACTOR_KEY = "user:01900000-0000-7000-8000-0000000000aa";

let testDb: TestDb;
let pool: DbPool;
let admin: Bun.SQL;
let uow: PostgresUnitOfWork;

beforeAll(async () => {
	await ensureManagedRoles();
	testDb = new TestDb(adminUrl());
	await testDb.start();
	pool = createDbPool({ url: testDb.url() });
	admin = new Bun.SQL(testDb.url());
	const roles: unknown = JSON.parse(await Bun.file(ROLES_JSON).text());
	const migrated = await runMigrations(pool, {
		modules: [
			{ name: "events", folder: EVENTS_MIGRATIONS },
			{ name: "guestbook", folder: GUESTBOOK_MIGRATIONS },
			{ name: "identity", folder: IDENTITY_MIGRATIONS },
		],
		roles,
	});
	if (!migrated.ok) {
		throw migrated.error;
	}
	uow = new PostgresUnitOfWork(pool, new FakeClock(T0));
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
	await admin?.close();
	await pool?.close(5_000);
	await testDb?.stop();
});

describe("request_key.response_body (jsonb)", () => {
	test("객체를 쓰면 jsonb_typeof 가 object 이고 값이 그대로 읽힌다", async () => {
		const body = { id: 7, name: "방명록", nested: { ok: true } };
		const written = await uow.run((tx) =>
			captureAppError(() =>
				tx.db.insert(requestKey).values({
					actorKey: ACTOR_KEY,
					key: KEY,
					requestHash: "h",
					status: "done",
					responseStatus: 201,
					responseBody: body,
					createdAt: T0,
				}),
			),
		);
		expect(written.ok).toBe(true);
		const [row] =
			await admin`select jsonb_typeof(response_body) as kind, response_body as body from identity.request_key where key = ${KEY}`;
		expect(row.kind).toBe("object");
		expect(row.body).toEqual(body);

		// Drizzle 읽기 경로도 객체를 그대로 돌려준다. 이중 직렬화를 구분하는 단언은 위의 `jsonb_typeof` 이고(내장 jsonb 의 읽기는 문자열을
		// 되파싱해 이 단언을 통과할 수 있다), 이 단언은 `fromDriver` 매핑이 바뀌는 회귀를 지킨다.
		const read = await uow.run((tx) =>
			captureAppError(() =>
				tx.db
					.select({ body: requestKey.responseBody })
					.from(requestKey)
					.where(eq(requestKey.key, KEY)),
			),
		);
		expect(read.ok).toBe(true);
		if (read.ok) {
			expect(read.value[0]?.body).toEqual(body);
		}
	});
});
