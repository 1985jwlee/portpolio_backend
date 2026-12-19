import { describe, expect, test } from "bun:test";
import { ENTROPY_THRESHOLD, scanResidual } from "./scan.ts";

const scheme = "postgres" + "://";
const fakeToken = "ghp" + "_" + "0".repeat(36);
// 마스킹을 거치지 않은 원문 — 이 검사가 마스킹과 독립임을 보인다.
const randomish = "q7Zk2LmX9pRv4TnB8wYc3HdF6sJa1GeU";

describe("scanResidual", () => {
	test("떠돌이 % 가 있어도 유효한 퍼센트 인코딩 키-값은 잡는다 — REVIEW-8", () => {
		expect(scanResidual("retry 100% then /cb?code%3Dab12cd34ef")).toContain(
			"secret-keyword-value",
		);
	});
	test("엔트로피 문턱을 고정한다", () => {
		expect(ENTROPY_THRESHOLD).toBe(3.5);
	});
	test("마스킹 없이 원문 비밀을 차단한다", () => {
		expect(scanResidual(`password=${randomish}`)).toContain(
			"secret-keyword-value",
		);
		expect(scanResidual(`x ${randomish} y`)).toContain("high-entropy-run");
		expect(scanResidual(`${scheme}u:p@h`)).toContain(
			"credential-url-or-prefix",
		);
		expect(scanResidual(fakeToken)).toContain("credential-url-or-prefix");
		expect(scanResidual("Authorization: Bearer abcdefghij")).toContain(
			"credential-url-or-prefix",
		);
	});
	test("퍼센트·\\u 인코딩된 키워드-값을 디코딩해 차단한다", () => {
		expect(scanResidual("/cb?code%3Dabcdef")).toContain("secret-keyword-value");
		const escaped = "token\\u003dabcdef";
		expect(scanResidual(escaped)).toContain("secret-keyword-value");
	});
	test("base64·16진으로 감싼 비밀을 디코딩해 차단한다", () => {
		const b64 = Buffer.from("Authorization: Bearer abcdefghijkl").toString(
			"base64",
		);
		expect(scanResidual(`h=${b64}`)).toContain("credential-url-or-prefix");
		const hex = Buffer.from(`${scheme}user:pw0000@host/db`).toString("hex");
		expect(scanResidual(hex)).toContain("credential-url-or-prefix");
	});
	test("자리표시자·지문·[redacted] 는 통과한다", () => {
		expect(
			scanResidual("code=<token> cookie: <cookie> [fp:0123456789ab]"),
		).toEqual([]);
		expect(scanResidual("password=[redacted]")).toEqual([]);
	});
	test("일반 문장·스택 프레임·경로는 통과한다(거짓 양성 기준선)", () => {
		expect(scanResidual("로그인 콜백 처리 실패 — 상태 확인")).toEqual([]);
		expect(
			scanResidual("at handle (D:/x/apps/api/src/compose/routes.ts:12:3)"),
		).toEqual([]);
		expect(
			scanResidual("/api/auth/github/callback HTTP 500 err.code E_INFRA"),
		).toEqual([]);
		expect(scanResidual("ADMIN_GITHUB_IDS_MISSING_CONFIG_VALUE_X")).toEqual([]);
	});
	test("scan.ts 소스는 mask 를 import 하지 않는다(독립성)", async () => {
		const source = await Bun.file(new URL("./scan.ts", import.meta.url)).text();
		expect(source).not.toMatch(/from\s+["'][^"']*mask/);
	});
});
