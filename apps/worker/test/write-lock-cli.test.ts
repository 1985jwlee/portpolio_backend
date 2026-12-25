// `admin write-lock` 의 인자 해석과 출력(L2) — DB 는 타지 않는다.
import { describe, expect, test } from "bun:test";
import { Result, TransientError } from "@pf/kernel";
import { parseWriteLockArgs, runWriteLock } from "../src/compose/write-lock.ts";

const TRACE = "00000000-0000-7000-8000-000000000001";

describe("write-lock 인자", () => {
	test("on·off·--reason 을 읽는다", () => {
		expect(parseWriteLockArgs(["on"])).toEqual(Result.ok({ locked: true }));
		expect(parseWriteLockArgs(["off"])).toEqual(Result.ok({ locked: false }));
		expect(parseWriteLockArgs(["on", "--reason", "점검"])).toEqual(
			Result.ok({ locked: true, reason: "점검" }),
		);
	});

	test.each([
		[[]],
		[["lock"]],
		[["off", "--reason", "x"]],
		[["on", "--reason"]],
		[["on", "--force"]],
		[["on", "--reason", "a", "b"]],
	])("%j 는 거절한다", (args) => {
		expect(parseWriteLockArgs(args).ok).toBe(false);
	});
});

describe("write-lock 실행", () => {
	test("일시 오류는 코드와 다시 실행 안내만 내고 1 이다", async () => {
		const lines: string[] = [];
		const code = await runWriteLock(
			{ locked: true },
			{
				setLock: {
					execute: async () =>
						Result.err(new TransientError({ message: "secret-url" })),
				},
				ids: { next: () => TRACE },
			},
			(line) => lines.push(line),
		);
		expect(code).toBe(1);
		expect(lines).toHaveLength(2);
		expect(lines.join("\n")).not.toContain("secret-url");
	});
});
