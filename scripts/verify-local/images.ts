// images — `--images` 단계: WSL docker 로 `.github/workflows/build.yml` 의 이미지 확인 기준을 로컬에서 되풀이한다(R-3~R-6).
// 이름은 pf-localverify-* 로 한정하고, 끝나면(실패해도) 컨테이너와 이미지를 지운다. Trivy 스캔·푸시는 CI 몫이다.

export const IMAGE_SERVER = "pf-localverify-server:local";
export const IMAGE_WEB = "pf-localverify-web:local";
export const WEB_CONTAINER = "pf-localverify-web";

/** WSL 안에서 `bash -c` 로 도는 스크립트. 줄마다 `RESULT <이름> <0|1> <설명>` 을 낸다. */
export const IMAGES_SCRIPT = `
set -u
cleanup() {
  docker rm -f ${WEB_CONTAINER} >/dev/null 2>&1
  docker rmi -f ${IMAGE_SERVER} ${IMAGE_WEB} >/dev/null 2>&1
}
trap cleanup EXIT
ok() { echo "RESULT $1 0 $2"; }
ng() { echo "RESULT $1 1 $2"; }

# R-3 — 운영 compose 해석 원 출력(환경 변수가 없으면 종료 코드가 0 이 아닐 수 있다 — 관측)
docker compose -f infra/compose/compose.live.yaml config >/tmp/pf-live-config.txt 2>&1
echo "RESULT compose-live-config-exit $? 원 종료 코드(관측)"

docker build -q -f infra/docker/Dockerfile.server -t ${IMAGE_SERVER} . >/dev/null 2>&1 && ok build-server "server 이미지 빌드" || ng build-server "server 이미지 빌드 실패"
docker build -q -f infra/docker/Dockerfile.web -t ${IMAGE_WEB} . >/dev/null 2>&1 && ok build-web "web 이미지 빌드" || ng build-web "web 이미지 빌드 실패"

for cmd in apps/api/src/main.ts apps/worker/src/main.ts scripts/db-migrate.ts; do
  docker run --rm --read-only --tmpfs /tmp --cap-drop ALL ${IMAGE_SERVER} bun "$cmd" >/dev/null 2>&1
  code=$?
  [ "$code" = 78 ] && ok "smoke-$cmd" "설정 없이 종료 코드 78" || ng "smoke-$cmd" "종료 코드 $code (78 아님)"
done

docker run -d --name ${WEB_CONTAINER} --read-only --tmpfs /tmp --tmpfs /app/apps/web/.next/cache --cap-drop ALL \\
  --security-opt no-new-privileges:true -p 127.0.0.1:3010:3000 ${IMAGE_WEB} >/dev/null 2>&1 || ng web-run "web 컨테이너 기동 실패"
ready=no
for _ in $(seq 1 30); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:3010/healthz || true)" = 200 ] && { ready=yes; break; }
  sleep 1
done
[ "$ready" = yes ] && ok web-healthz "/healthz 200" || ng web-healthz "/healthz 30초 안에 200 아님"
curl -s -D - -o /dev/null --max-time 10 http://127.0.0.1:3010/ko | grep -iE '^content-security-policy:.*nonce-' >/dev/null && ok web-csp-nonce "CSP 에 nonce" || ng web-csp-nonce "CSP nonce 없음"
start=$(date +%s)
docker stop -t 15 ${WEB_CONTAINER} >/dev/null 2>&1
elapsed=$(( $(date +%s) - start ))
code=$(docker inspect -f '{{.State.ExitCode}}' ${WEB_CONTAINER} 2>/dev/null)
{ [ "$elapsed" -lt 15 ] && { [ "$code" = 0 ] || [ "$code" = 143 ]; }; } && ok web-stop "docker stop \${elapsed}s, 종료 코드 $code" || ng web-stop "docker stop \${elapsed}s, 종료 코드 $code"
`;

export type ImageRow = {
	readonly id: string;
	readonly ok: boolean;
	readonly detail: string;
};

/** 스크립트의 `RESULT` 줄을 읽는다. compose-live-config-exit 은 관측이라 ok 를 항상 true 로 둔다. */
export function parseImageResults(stdout: string): ImageRow[] {
	const rows: ImageRow[] = [];
	for (const line of stdout.split("\n")) {
		const match = /^RESULT (\S+) (\d+) (.*)$/.exec(line.trim());
		if (match === null) continue;
		const [, id, code, detail] = match;
		if (id === undefined || code === undefined) continue;
		const observeOnly = id === "compose-live-config-exit";
		rows.push({
			id,
			ok: observeOnly || code === "0",
			detail: observeOnly ? `원 종료 코드 ${code}` : (detail ?? ""),
		});
	}
	return rows;
}

/** 스크립트가 반드시 내야 하는 결과 이름. 스크립트가 중간에 죽으면 줄이 모자라므로 모자란 것도 실패다. */
export const EXPECTED_IMAGE_IDS: readonly string[] = [
	"compose-live-config-exit",
	"build-server",
	"build-web",
	"smoke-apps/api/src/main.ts",
	"smoke-apps/worker/src/main.ts",
	"smoke-scripts/db-migrate.ts",
	"web-healthz",
	"web-csp-nonce",
	"web-stop",
];

/** 실패한 항목과 빠진 항목의 설명 목록(빈 배열이면 통과). */
export function imageProblems(rows: readonly ImageRow[]): string[] {
	const seen = new Set(rows.map((r) => r.id));
	return [
		...rows.filter((r) => !r.ok).map((r) => `${r.id} 실패`),
		...EXPECTED_IMAGE_IDS.filter((id) => !seen.has(id)).map(
			(id) => `${id} 결과 없음`,
		),
	];
}
