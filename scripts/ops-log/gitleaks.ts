// gitleaks 실행 — `--apply` 의 전제조건(④, RT-1). 저장소 CI 가 쓰는 버전과 같아야 한다.
// 이 스크립트는 gitleaks 를 내려받지 않는다. 설치는 사람이 런북 절차대로 한다.

/** 기대 버전 — `.github/workflows/ci.yml` 의 `GITLEAKS_VERSION` 과 같은 값이다. 바꿀 때 함께 바꾼다. */
export const EXPECTED_GITLEAKS_VERSION = "8.30.1";

export interface GitleaksRunner {
	/** 실행 가능하면 버전 문자열, 실행할 수 없으면 null. */
	version(): Promise<string | null>;
	/** 텍스트를 검사해 발견 개수만 돌려준다(일치한 문자열은 버린다). 실행 실패는 throw. */
	scan(text: string): Promise<{ findings: number }>;
}

/** gitleaks JSON 보고서에서 발견 개수만 센다. `Secret`·`Match` 같은 값은 읽지 않는다. */
export function countFindings(stdout: string): number {
	const trimmed = stdout.trim();
	if (trimmed === "") {
		return 0;
	}
	const report: unknown = JSON.parse(trimmed);
	if (!Array.isArray(report)) {
		throw new Error("gitleaks 보고서가 배열이 아니다");
	}
	return report.length;
}

/** `gitleaks version` 출력에서 버전 숫자만 뽑는다(`v` 접두 허용). */
export function parseVersion(stdout: string): string | null {
	const match = /(\d+\.\d+\.\d+)/.exec(stdout);
	return match?.[1] ?? null;
}

async function run(
	command: readonly string[],
	stdin?: string,
): Promise<{ code: number; stdout: string }> {
	const proc = Bun.spawn([...command], {
		stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
		stdout: "pipe",
		stderr: "ignore",
	});
	const stdout = await new Response(proc.stdout).text();
	return { code: await proc.exited, stdout };
}

/** `command` 는 실행 파일과 앞 인자(예: `["wsl","-d","Ubuntu-26.04","--","gitleaks"]`)다. 셸을 거치지 않는다. */
export function createGitleaksRunner(
	command: readonly string[],
): GitleaksRunner {
	return {
		async version() {
			try {
				const { code, stdout } = await run([...command, "version"]);
				return code === 0 ? parseVersion(stdout) : null;
			} catch {
				return null;
			}
		},
		async scan(text) {
			const { code, stdout } = await run(
				[
					...command,
					"stdin",
					"--max-decode-depth",
					"3",
					"--no-banner",
					"--report-format",
					"json",
					"--report-path",
					"-",
				],
				text,
			);
			// 종료 코드: 0 발견 없음, 1 발견 있음. 그 밖은 실행 실패다.
			if (code !== 0 && code !== 1) {
				throw new Error(`gitleaks 실행 실패(종료 코드 ${code})`);
			}
			return { findings: countFindings(stdout) };
		},
	};
}
