// TD-11 11-1 — 서버(ApiRoot 조립)가 계약 format(date-time: UTC Z 만)을 등록하는가. 로드 순서·여부는 한 프로세스 안에서 통제할 수 없어
// 서브프로세스(L3)로 판정한다(KB #79, DV-047). 프로브는 ApiRoot 와 elysia 만 임포트한다.
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const API_DIR = fileURLToPath(new URL("../", import.meta.url));
const PROBE = fileURLToPath(
	new URL("./support/format-probe.ts", import.meta.url),
);

test("T1 서버 조립은 오프셋·공백 date-time 을 400 validation_failed 로, Z 는 통과시킨다", async () => {
	const proc = Bun.spawn([process.execPath, PROBE], {
		cwd: API_DIR,
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code !== 0) {
		throw new Error(`프로브가 ${code} 로 끝났다\n${stderr}`);
	}
	expect(JSON.parse(stdout.trim().split("\n").at(-1) ?? "")).toEqual({
		offset: { status: 400, code: "validation_failed" },
		space: { status: 400, code: "validation_failed" },
		z: { status: 200, code: null },
	});
}, 30_000);
