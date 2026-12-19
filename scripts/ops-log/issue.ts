// 이슈·댓글 본문을 만든다. 허용 필드만 싣고(원문 줄을 통째로 싣지 않는다), 만든 결과에 독립 잔여 검사를 한 번 더 돌린다.
import type { Group } from "./policy.ts";
import { scanResidual } from "./scan.ts";

export type Rendered =
	| { readonly ok: true; readonly title: string; readonly body: string }
	| { readonly ok: false; readonly blocked: readonly string[] };

export interface RenderedComment {
	readonly ok: boolean;
	readonly body: string;
	readonly blocked: readonly string[];
}

const TITLE_MSG_LIMIT = 60;

/** 중복 판정 표식 — 이슈 제목 끝. */
export function fpTag(fp: string): string {
	return `[fp:${fp}]`;
}

function codeSpan(text: string): string {
	return `\`${text.replaceAll("`", "'")}\``;
}

/** 새 이슈의 제목·본문. 잔여 비밀이 있으면 `blocked`(규칙 이름) 만 돌려준다. */
export function renderIssue(
	group: Group,
	options: {
		readonly recurrenceOf?: number;
		readonly inputHash8?: string;
	} = {},
): Rendered {
	const e = group.event;
	const title = `[ops-log] ${e.app} ${e.msg.slice(0, TITLE_MSG_LIMIT)} ${fpTag(group.fp)}`;
	const lines: string[] = [];
	if (options.recurrenceOf !== undefined) {
		lines.push(`재발 — 이전 #${options.recurrenceOf}`, "");
	}
	lines.push(
		`- 앱: ${codeSpan(e.app)}`,
		`- 수준: ${codeSpan(e.level)}`,
		`- 메시지: ${codeSpan(e.msg)}`,
	);
	if (e.errCode !== undefined) {
		lines.push(`- 오류 코드: ${codeSpan(e.errCode)}`);
	}
	if (e.errKind !== undefined) {
		lines.push(`- 오류 종류: ${codeSpan(e.errKind)}`);
	}
	if (e.path !== undefined) {
		lines.push(`- 경로: ${codeSpan(e.path)}`);
	}
	if (e.status !== undefined) {
		lines.push(`- 상태: ${e.status}`);
	}
	lines.push(`- 건수: ${group.count}`);
	if (group.firstTs !== undefined && group.lastTs !== undefined) {
		lines.push(`- 처음: ${group.firstTs}`, `- 마지막: ${group.lastTs}`);
	}
	if (e.stack.length > 0) {
		lines.push("", "스택 앞 프레임:", "```", ...e.stack, "```");
	}
	lines.push("", `<!-- ops-log-fp:${group.fp} -->`);
	if (options.inputHash8 !== undefined) {
		lines.push(`<!-- ops-log-input:${options.inputHash8} -->`);
	}
	const body = lines.join("\n");
	const blocked = scanResidual(`${title}\n${body}`);
	return blocked.length > 0
		? { ok: false, blocked }
		: { ok: true, title, body };
}

/** 열린 이슈에 다는 발생 갱신 댓글 — 건수·처음/마지막 시각·입력 해시 8자만 싣는다. */
export function renderRecurrenceComment(
	group: Group,
	options: { readonly inputHash8: string },
): RenderedComment {
	const lines = [`발생 갱신 — 건수 ${group.count}`];
	if (group.firstTs !== undefined && group.lastTs !== undefined) {
		lines.push(`처음 ${group.firstTs}, 마지막 ${group.lastTs}`);
	}
	lines.push("", `<!-- ops-log-input:${options.inputHash8} -->`);
	const body = lines.join("\n");
	const blocked = scanResidual(body);
	return { ok: blocked.length === 0, body, blocked };
}
