// db-env — 일회용 Postgres(pf-localverify, 호스트 55434)로 향하는 DATABASE_URL_* 네 값을 만든다(RT-4).
// 사람의 dev DB(55432)를 건드리지 않게, 부모 환경(.env.dev 가 읽힌 것)의 주소에서 호스트·포트만 바꾼다.
// 값(비밀번호 포함)은 어디에도 쓰지 않는다 — 오류에는 키 이름만 담는다.

export const DB_ENV_KEYS = [
	"DATABASE_URL_API",
	"DATABASE_URL_GATEWAY",
	"DATABASE_URL_WORKER",
	"DATABASE_URL_MIGRATOR",
] as const;

export const LOCALVERIFY_DB_HOST = "127.0.0.1";
export const LOCALVERIFY_DB_PORT = 55434;

export type DbEnv =
	| { readonly ok: true; readonly env: Record<string, string> }
	| { readonly ok: false; readonly badKeys: readonly string[] };

/** 부모 환경에서 네 키를 읽어 호스트·포트만 바꾼 객체를 돌려준다. 없거나 주소가 아니면 그 키 이름들만 돌려준다. */
export function buildDbEnv(
	parent: Readonly<Record<string, string | undefined>>,
): DbEnv {
	const env: Record<string, string> = {};
	const badKeys: string[] = [];
	for (const key of DB_ENV_KEYS) {
		const raw = parent[key];
		const url = raw === undefined || raw === "" ? undefined : URL.parse(raw);
		if (url === null || url === undefined) {
			badKeys.push(key);
			continue;
		}
		url.hostname = LOCALVERIFY_DB_HOST;
		url.port = String(LOCALVERIFY_DB_PORT);
		env[key] = url.toString();
	}
	return badKeys.length === 0 ? { ok: true, env } : { ok: false, badKeys };
}
