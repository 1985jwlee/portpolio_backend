import { describe, expect, test } from "bun:test";
import { intentFor } from "../src/lib/intent-key.ts";

let next = 0;
const newId = () => `k${++next}`;

describe("intentFor", () => {
	test("같은 입력이면 같은 키, 달라지면 새 키", () => {
		const first = intentFor<{ body: string; displayName?: string }>(
			undefined,
			{ body: "a" },
			newId,
		);
		expect(intentFor(first, { body: "a" }, newId)).toBe(first);
		expect(intentFor(first, { body: "b" }, newId).key).not.toBe(first.key);
		expect(
			intentFor(first, { body: "a", displayName: "x" }, newId).key,
		).not.toBe(first.key);
	});
});
