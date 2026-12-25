import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
	type Advisory,
	type CheckInput,
	classifyHttpFailure,
	directDependencies,
	type Exception,
	type Fetch,
	IGNORED,
	isIgnored,
	judgeAdvisory,
	runCheck,
	TARGETS,
} from "./check-advisories.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url)).replace(
	/[\\/]$/,
	"",
);
const FIXTURED = ["elysia", "next", "bun", "drizzle-orm"] as const;

async function fixture(name: string): Promise<Advisory[]> {
	return Bun.file(`${ROOT}/scripts/fixtures/advisories/${name}.json`).json();
}

/** 고정 입력에서 현재 버전에 해당하거나 판정할 수 없는 high·critical 권고. */
async function blocking(name: string, version: string): Promise<string[]> {
	const packages = TARGETS[name]?.packages ?? [];
	return (await fixture(name))
		.filter((a) => a.severity === "high" || a.severity === "critical")
		.filter((a) => judgeAdvisory(a, packages, version) !== "not_affected")
		.map((a) => a.ghsa_id);
}

function advisory(
	range: string,
	patched: string | null = null,
	severity = "high",
	id = "GHSA-test",
): Advisory {
	return {
		ghsa_id: id,
		severity,
		vulnerabilities: [
			{
				package: { name: "elysia" },
				vulnerable_version_range: range,
				patched_versions: patched,
			},
		],
	};
}

describe("저장소의 고정 버전", () => {
	test.each([...FIXTURED])(
		"%s 는 high 이상 권고에 해당하지 않는다",
		async (name) => {
			const version = (await directDependencies(ROOT)).get(name) ?? "";
			// 만료는 아래 "예외" 시험과 실제 검사가 본다.
			const found = await blocking(name, version);
			const left = found.filter(
				(id) => !IGNORED.some((e) => isIgnored([e], id, e.until, version)),
			);
			expect(left).toEqual([]);
		},
	);

	test("직접 의존이 감시 대상과 같다", async () => {
		const names = [...(await directDependencies(ROOT)).keys()];
		expect(names.sort()).toEqual(Object.keys(TARGETS).sort());
	});
});

describe("판정", () => {
	test.each([
		["elysia", "1.4.30", 14],
		["elysia", "1.4.34", 0],
		["next", "16.4.5", 5],
		["next", "16.5.3", 0],
		["bun", "1.4.4", 1],
		["bun", "1.5.0", 0],
		["drizzle-orm", "0.45.1", 1],
		// 하한 없는 항목 때문에 걸린다. 통과는 IGNORED 의 예외가 맡는다.
		["drizzle-orm", "0.45.4", 1],
	])("%s %s 의 high 이상은 %i건이다", async (name, version, count) => {
		expect(await blocking(name, version)).toHaveLength(count);
	});

	test.each([
		["<= 1.4.30", null, "1.4.30", "affected"],
		["<= 1.4.30", null, "1.4.31", "not_affected"],
		[">= 16.0.0 < 16.3.?", null, "16.3.9", "affected"],
		[">= 16.0.0 < 16.3.?", null, "16.4.0", "not_affected"],
		["10.x", null, "10.9.9", "affected"],
		["10.x", null, "11.0.0", "not_affected"],
		[">= 13.5.1", "14.2.10, 16.1.7", "16.1.7", "not_affected"],
		[">= 13.5.1", "15.5.14, 16.1.7", "16.0.0", "affected"],
		// 쉼표로 이은 구간은 합이다. 전부를 AND 로 읽으면 놓친다.
		[">=13.0.0 <15.0.8, >=16.0.0 <16.1.5", null, "16.0.5", "affected"],
		["15.0.0 - 15.4.4", null, "15.2.0", "affected"],
		["19.0.0, 19.3.0", null, "19.3.0", "affected"],
		[">=15, >=16", "16.0.9", "16.0.0", "undetermined"],
		[">=15, >=16", "16.0.9", "14.0.0", "not_affected"],
		["all versions", null, "1.0.0", "undetermined"],
		// `.x` 는 적은 자리와 연산자대로 읽는다.
		["16.3.x", null, "16.3.9", "affected"],
		["16.3.x", null, "16.4.0", "not_affected"],
		["<10.x", null, "9.9.9", "affected"],
		["<10.x", null, "10.5.0", "not_affected"],
		["<=10.x", null, "10.5.0", "affected"],
		[">=10.x", null, "12.0.0", "affected"],
		[">10.x", null, "10.9.9", "not_affected"],
		[">10.x", null, "11.0.0", "affected"],
		[">= 9.0.0", "10.x", "10.5.0", "affected"],
	] as const)("%s (고침 %p) %s → %s", (range, patched, version, verdict) => {
		expect(judgeAdvisory(advisory(range, patched), ["elysia"], version)).toBe(
			verdict,
		);
	});

	// 한 권고의 다른 항목이 적은 고친 버전이 이 항목의 창을 가리면 안 된다.
	test.each([
		["<= 1.4.2", "1.4.3", ">= 1.4.4 < 1.4.7", "1.4.7", "1.4.5", "affected"],
		["< 1.4.31", "1.4.31", ">=1.4.32 <1.4.33", "1.4.33", "1.4.32", "affected"],
		["<= 1.4.2", "1.4.3", ">= 1.4.4", null, "1.4.5", "affected"],
		[
			">= 16.0.0 < 16.3.?",
			"16.3.?",
			">= 16.4.0 <= 16.4.2",
			"16.4.3",
			"16.4.1",
			"affected",
		],
		[
			">= 16.0.0 < 16.3.?",
			"16.3.?",
			">= 16.4.0",
			"16.4.3",
			"16.4.1",
			"affected",
		],
		["10.x", "10.x", ">= 11.0.0", "11.0.2", "11.0.1", "affected"],
		["< 1.4.3", "1.4.3", ">= 1.0.0", null, "1.4.5", "affected"],
		["<= 1.4.2", "1.4.3", "< 1.4.7", null, "1.4.5", "affected"],
		["< 1.4.3", "1.4.3", ">= 1.0.0 <= 1.4.6", "1.5.0", "1.4.5", "affected"],
		["< 1.4.3", "1.4.3", ">= 1.0.0 <= 1.4.6", "1.4.3", "1.4.5", "affected"],
		["<= 1.4.2", "1.4.3", "< 1.4.7", "1.4.7", "1.4.5", "affected"],
		["< 1.4.3", "1.4.3", "< 2.0.0", "2.0.0", "1.4.5", "affected"],
		// 사전 배포판 상한이어도 다른 항목의 고침으로 빼지 않는다(drizzle-orm 의 실제 권고).
		[
			"<= 0.45.1",
			"0.45.2",
			"<= 1.0.0-beta.19",
			"1.0.0-beta.20",
			"0.45.4",
			"affected",
		],
		[
			"<= 0.45.1",
			"0.45.2",
			"<= 1.0.0-beta.19",
			"1.0.0-beta.20",
			"0.44.0",
			"affected",
		],
	] as const)(
		"두 항목 %s(고침 %p) · %s(고침 %p) %s → %s",
		(rangeA, patchedA, rangeB, patchedB, version, verdict) => {
			const vulnerabilities = [
				...(advisory(rangeA, patchedA).vulnerabilities ?? []),
				...(advisory(rangeB, patchedB).vulnerabilities ?? []),
			];
			const two = { ...advisory(rangeA), vulnerabilities };
			expect(judgeAdvisory(two, ["elysia"], version)).toBe(verdict);
		},
	);

	test("다른 패키지의 항목은 보지 않는다", () => {
		expect(judgeAdvisory(advisory("<= 9.0.0"), ["next"], "1.0.0")).toBe(
			"not_affected",
		);
	});
});

describe("예외", () => {
	const exceptions: Exception[] = [
		{
			id: "GHSA-test",
			reason: "시험",
			minVersion: "1.0.0",
			until: "2026-06-15",
		},
	];

	test.each([
		["2026-06-14", true],
		["2026-06-15", true],
		["2026-06-16", false],
	])("%s 에 유효한가 → %p", (today, expected) => {
		expect(isIgnored(exceptions, "GHSA-test", today, "1.0.0")).toBe(expected);
	});

	test("등록한 예외의 기한은 날짜 모양이다", () => {
		for (const exception of IGNORED) {
			expect(exception.until).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		}
	});

	test.each([
		["2027-03-31", 0],
		["2027-04-01", 1],
	])("drizzle-orm 예외는 %s 에 %i 로 끝난다", async (today, expected) => {
		const code = await run(respond(await fixture("drizzle-orm")), {
			dependencies: new Map([["drizzle-orm", "0.45.4"]]),
			exceptions: IGNORED,
			today,
		});
		expect(code).toBe(expected);
	});

	test.each([
		["0.45.1", 1],
		["0.45.2", 0],
		["0.45.4", 0],
	])("drizzle-orm %s 은 만료 전에 %i 로 끝난다", async (version, expected) => {
		const code = await run(respond(await fixture("drizzle-orm")), {
			dependencies: new Map([["drizzle-orm", version]]),
			exceptions: IGNORED,
			today: "2026-12-25",
		});
		expect(code).toBe(expected);
	});

	test("기한이 지난 예외는 가리지 않고 만료를 알린다", async () => {
		const lines: string[] = [];
		const code = await run(respond([advisory("<= 9.0.0")]), {
			exceptions,
			today: "2026-06-16",
			log: (line) => lines.push(line),
		});
		expect(code).toBe(1);
		expect(lines.join("\n")).toContain("예외 만료");
	});
});

function respond(
	body: unknown,
	status = 200,
	headers: Record<string, string> = {},
): Fetch {
	return async () =>
		new Response(typeof body === "string" ? body : JSON.stringify(body), {
			status,
			headers,
		});
}

function run(fetchFn: Fetch, over: Partial<CheckInput> = {}): Promise<number> {
	return runCheck({
		dependencies: new Map([["elysia", "1.0.0"]]),
		fetchFn,
		token: undefined,
		today: "2026-01-01",
		allowUnreachable: true,
		exceptions: [],
		log: () => {},
		...over,
	});
}

const unreachable: Fetch = async () => {
	throw new TypeError("연결 거부");
};

describe("조회 실패", () => {
	test.each([
		["401", respond("{}", 401)],
		["한도 표시 없는 403", respond("{}", 403)],
		["404", respond("{}", 404)],
		["JSON 이 아닌 응답", respond("<html>")],
		["배열이 아닌 응답", respond({ message: "x" })],
	])("%s 은 일시 장애 허용으로도 2 다", async (_, fetchFn) => {
		expect(await run(fetchFn)).toBe(2);
	});

	test.each([
		["500", respond("{}", 500)],
		["429", respond("{}", 429)],
		["retry-after 403", respond("{}", 403, { "retry-after": "60" })],
		["한도 초과 403", respond("{}", 403, { "x-ratelimit-remaining": "0" })],
		["연결 실패", unreachable],
	])("%s 은 허용하면 0, 아니면 2 다", async (_, fetchFn) => {
		expect(await run(fetchFn)).toBe(0);
		expect(await run(fetchFn, { allowUnreachable: false })).toBe(2);
	});

	test("남은 한도가 있는 403 은 거절이다", () => {
		const headers = new Headers({ "x-ratelimit-remaining": "3" });
		expect(classifyHttpFailure(403, headers)).toBe("rejected");
	});

	test("이미 찾은 해당 권고는 조회 실패보다 우선한다", async () => {
		const fetchFn: Fetch = async (url) =>
			url.includes("elysia")
				? new Response(JSON.stringify([advisory("<= 9.0.0")]))
				: new Response("{}", { status: 401 });
		const dependencies = new Map([
			["elysia", "1.0.0"],
			["next", "1.0.0"],
		]);
		expect(await run(fetchFn, { dependencies })).toBe(1);
	});
});

describe("검사", () => {
	const next = "https://api.github.com/page2";

	test("두 번째 페이지의 권고를 읽는다", async () => {
		const fetchFn: Fetch = async (url) =>
			url === next
				? new Response(JSON.stringify([advisory("<= 9.0.0")]))
				: new Response("[]", {
						headers: { link: `<${next}>; rel="next"` },
					});
		expect(await run(fetchFn)).toBe(1);
	});

	test("토큰을 다른 호스트의 다음 페이지로 보내지 않는다", async () => {
		const urls: string[] = [];
		const fetchFn: Fetch = async (url) => {
			urls.push(url);
			return new Response("[]", {
				headers: { link: '<https://example.test/p2>; rel="next"' },
			});
		};
		expect(await run(fetchFn, { token: "t" })).toBe(2);
		expect(urls).toHaveLength(1);
	});

	test("medium 이하는 출력만 한다", async () => {
		const body = [advisory("<= 9.0.0", null, "medium")];
		expect(await run(respond(body))).toBe(0);
	});

	test.each([
		["감시 대상에 없는 의존", new Map([["left-pad", "1.0.0"]])],
		["범위 고정", new Map([["elysia", "^1.0.0"]])],
	])("%s 은 설정 오류다", async (_, dependencies) => {
		expect(await run(respond([]), { dependencies })).toBe(2);
	});
});
