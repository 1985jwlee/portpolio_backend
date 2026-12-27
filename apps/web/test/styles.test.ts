import { describe, expect, test } from "bun:test";

const root = new URL("../../../", import.meta.url);
const read = (path: string) => Bun.file(new URL(path, root)).text();

/** `selector {` 부터 첫 닫는 중괄호까지의 색 선언. */
function colorsOf(css: string, selector: string): Record<string, string> {
	const start = css.indexOf(`${selector} {`);
	const block = css.slice(start, css.indexOf("}", start));
	return Object.fromEntries(
		[...block.matchAll(/(--color-[\w-]+):\s*(#[0-9a-f]{6});/g)].map((found) => [
			found[1],
			found[2],
		]),
	);
}

describe("스타일", () => {
	// 대비 증명은 설계 토큰의 값에 대한 것이다.
	test("web 의 색마다 라이트·다크 값이 설계 토큰과 같다", async () => {
		const design = await read("docs/design/ui/tokens.css");
		const light = colorsOf(design, "@theme");
		const dark = colorsOf(design, ':root[data-theme="dark"]');
		const web = [
			...(await read("apps/web/src/styles/tokens.css")).matchAll(
				/(--color-[\w-]+): light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\);/g,
			),
		];
		expect(web.length).toBeGreaterThan(10);
		for (const [, name = "", lightValue, darkValue] of web) {
			expect([name, lightValue, darkValue]).toEqual([
				name,
				light[name],
				dark[name],
			]);
		}
	});

	// 서버 HTML 의 `style="…"` 은 CSP 가 막는다.
	test("JSX 에 style 속성이 없다", async () => {
		const source = new URL("apps/web/src/", root);
		const found: string[] = [];
		let files = 0;
		for await (const path of new Bun.Glob("**/*.tsx").scan({
			cwd: Bun.fileURLToPath(source),
		})) {
			files += 1;
			const text = await read(`apps/web/src/${path.replaceAll("\\", "/")}`);
			if (/\sstyle=/.test(text)) found.push(path);
		}
		expect(files).toBeGreaterThan(10);
		expect(found).toEqual([]);
	});
});
