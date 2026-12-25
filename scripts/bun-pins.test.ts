import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

// Bun 버전이 적힌 곳은 `.bun-version` 을 기준으로 모두 같아야 한다. 한 곳만 빠뜨린 업그레이드를 잡는다.
const ROOT = fileURLToPath(new URL("../", import.meta.url));

function read(path: string): Promise<string> {
	return Bun.file(`${ROOT}${path}`).text();
}

test("Bun 고정 지점이 모두 같다", async () => {
	const expected = (await read(".bun-version")).trim();
	const root = JSON.parse(await read("package.json"));
	const web = JSON.parse(await read("apps/web/package.json"));
	const pins: [string, string][] = [
		["packageManager", root.packageManager.replace(/^bun@/, "")],
		["package.json @types/bun", root.devDependencies["@types/bun"]],
		["apps/web @types/bun", web.devDependencies["@types/bun"]],
	];
	for (const file of ["Dockerfile.server", "Dockerfile.web"]) {
		const text = await read(`infra/docker/${file}`);
		// `--platform` 이 붙거나 태그가 없는 줄도 센다. 태그가 없으면 빈 값이 되어 실패한다.
		const froms = [
			...text.matchAll(
				/^[ \t]*FROM[ \t]+(?:--\S+[ \t]+)*(?:docker\.io\/)?oven\/bun(?![\w./-])(?::([^@\s]+))?/gim,
			),
		];
		expect(froms.length).toBeGreaterThan(0);
		for (const [index, from] of froms.entries()) {
			pins.push([`${file} FROM ${index + 1}`, from[1] ?? ""]);
		}
	}
	expect(pins).toEqual(pins.map(([where]) => [where, expected]));
});
