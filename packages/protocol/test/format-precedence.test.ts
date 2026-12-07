// format 검증기 우선순위 시험 — Elysia 가 먼저 로드돼도 계약의 검증기(UTC Z 만)가 이긴다(DV-047).
// 로드 순서는 한 프로세스 안에서 뒤집을 수 없어 서브프로세스(L3)로 확인한다. cwd 는 elysia·@pf/protocol 을 해석하는 apps/api 다.
// 검증은 두 층이다: ① FormatRegistry 에 등록된 함수 ② 실제 Elysia 라우트의 body 검증(서버가 쓰는 길).
import { describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

// 경로는 fileURLToPath 로 — `URL.pathname` 은 공백·한글을 퍼센트 인코딩하고 Windows 에서 `/C:/…` 가 된다.
const API_DIR = fileURLToPath(new URL("../../../apps/api/", import.meta.url));
// 서브프로세스(cwd: apps/api)는 typebox 를 직접 해석하지 못하므로, 프로토콜 패키지가 쓰는 것의 절대 경로를 넘긴다.
const TYPEBOX = Bun.resolveSync("@sinclair/typebox", import.meta.dir);

type Probe = {
	readonly registry: {
		readonly offset: boolean;
		readonly space: boolean;
		readonly z: boolean;
		readonly badUuid: boolean;
	};
	readonly route: {
		readonly offset: number;
		readonly space: number;
		readonly z: number;
	};
};

const EXPECTED: Probe = {
	registry: { offset: false, space: false, z: true, badUuid: false },
	route: { offset: 422, space: 422, z: 200 },
};

async function probe(importOrder: readonly string[]): Promise<Probe> {
	const imports = importOrder
		.map((module) => `await import(${JSON.stringify(module)});`)
		.join("\n");
	const code = `${imports}
const { FormatRegistry } = await import(${JSON.stringify(TYPEBOX)});
const { Elysia, t } = await import("elysia");
const dt = FormatRegistry.Get("date-time");
const id = FormatRegistry.Get("uuid");
const app = new Elysia().post("/x", () => "ok", { body: t.Object({ at: t.String({ format: "date-time" }) }) });
const status = async (at) => (await app.handle(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ at }) }))).status;
console.log(JSON.stringify({
	registry: { offset: dt("2026-11-04T09:00:00+09:00"), space: dt("2026-11-04 09:00"), z: dt("2026-11-04T09:00:00.123Z"), badUuid: id("not-a-uuid") },
	route: { offset: await status("2026-11-04T09:00:00+09:00"), space: await status("2026-11-04 09:00"), z: await status("2026-11-04T09:00:00.123Z") },
}));`;
	// 실행 파일은 PATH 의 `bun` 이 아니라 지금 시험을 돌리는 바로 그것이다 — 버전 불일치와 ENOENT 를 피한다.
	const proc = Bun.spawn([process.execPath, "-e", code], {
		cwd: API_DIR,
		stdout: "pipe",
		stderr: "pipe",
	});
	const [out, err, exit] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (exit !== 0) {
		throw new Error(`서브프로세스 실패(${exit}): ${err}`);
	}
	return JSON.parse(out.trim());
}

describe("format 검증기 우선순위", () => {
	test("Elysia 가 쓰는 @sinclair/typebox 는 @pf/protocol 과 같은 물리 사본이다 — 갈리면 아래 두 시험이 회귀를 못 잡는다", () => {
		const elysiaEntry = Bun.resolveSync("elysia", API_DIR);
		const elysiaTypebox = Bun.resolveSync(
			"@sinclair/typebox",
			dirname(elysiaEntry),
		);
		expect(realpathSync(elysiaTypebox)).toBe(realpathSync(TYPEBOX));
	});

	test("Elysia 를 먼저 로드하고 @pf/protocol 을 나중에 로드해도 계약 검증기다 (등록·라우트 모두)", async () => {
		expect(await probe(["elysia", "@pf/protocol"])).toEqual(EXPECTED);
	});

	test("@pf/protocol 을 먼저 로드하고 Elysia 를 나중에 로드해도 계약 검증기다 (등록·라우트 모두)", async () => {
		expect(await probe(["@pf/protocol", "elysia"])).toEqual(EXPECTED);
	});
});
