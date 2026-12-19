// 같은 원인의 오류를 같은 지문으로 묶는다. 입력은 마스킹을 거친 이벤트뿐이다 — 비밀 값만 다른 두 줄이 같은 지문이 되도록.
import type { LogEvent } from "./parse.ts";

function normalizeMsg(msg: string): string {
	return msg
		.replace(/<num>|\d+/g, "#")
		.replace(/\s+/g, " ")
		.trim();
}

function normalizePath(path: string | undefined): string {
	return (path ?? "").replace(/\/(?:<num>|\d+)(?=\/|$)/g, "/:n");
}

// 마스킹이 4자리 이상 숫자를 <num> 으로 바꾸므로 정규화는 <num> 도 숫자와 같이 본다.
// 스택 첫 프레임의 줄·열 번호는 배포마다 달라지므로 지운다.
function normalizeFrame(frame: string | undefined): string {
	return (frame ?? "").replace(/:(?:<num>|\d+)(?::(?:<num>|\d+))?/g, "");
}

/** 12자 16진 지문. */
export function fingerprintOf(event: LogEvent): string {
	const parts = [
		event.app,
		event.level,
		normalizeMsg(event.msg),
		// 502(상위 연결 실패)와 504(상위 타임아웃)는 조치가 달라 normalizeMsg 가 지운 상태 코드를 따로 싣는다.
		event.status === undefined ? "" : String(event.status),
		event.errCode ?? "",
		event.errKind ?? "",
		normalizePath(event.path),
		normalizeFrame(event.stack[0]),
	];
	const hasher = new Bun.CryptoHasher("sha256");
	hasher.update(parts.join("\u0000"));
	return hasher.digest("hex").slice(0, 12);
}
