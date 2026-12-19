import { describe, expect, test } from "bun:test";
import {
	countFindings,
	EXPECTED_GITLEAKS_VERSION,
	parseVersion,
} from "./gitleaks.ts";

describe("gitleaks 보조 함수", () => {
	test("보고서에서 발견 개수만 센다", () => {
		expect(countFindings("")).toBe(0);
		expect(countFindings("[]")).toBe(0);
		expect(countFindings('[{"RuleID":"a"},{"RuleID":"b"}]')).toBe(2);
		expect(() => countFindings("{}")).toThrow();
	});
	test("버전 숫자를 뽑는다", () => {
		expect(parseVersion("v8.30.1\n")).toBe("8.30.1");
		expect(parseVersion("gitleaks version 8.30.1")).toBe("8.30.1");
		expect(parseVersion("")).toBeNull();
	});
	test("기대 버전이 CI 와 같다", async () => {
		const ci = await Bun.file(
			new URL("../../.github/workflows/ci.yml", import.meta.url),
		).text();
		expect(ci).toContain(EXPECTED_GITLEAKS_VERSION);
	});
});
