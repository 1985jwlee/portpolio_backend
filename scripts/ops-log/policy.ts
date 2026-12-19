// 등재 조건 — 어떤 오류를 이슈 후보로 삼을지 정한다(approach 4절 5항). 순수 함수다.
import { fingerprintOf } from "./fingerprint.ts";
import { type LogEvent, type ParsedLine, toEvent } from "./parse.ts";

export interface Group {
	readonly fp: string;
	readonly event: LogEvent;
	readonly count: number;
	readonly firstTs?: string;
	readonly lastTs?: string;
	readonly fatal: boolean;
}

export interface Selection {
	/** 이번 실행에서 등재(또는 갱신)할 그룹. */
	readonly post: readonly Group[];
	/** 조건은 충족했으나 `maxIssues` 를 넘어 요약에만 남는 그룹. */
	readonly overflow: readonly Group[];
	/** 건수 미달로 건너뛴 그룹. */
	readonly belowMin: readonly Group[];
	readonly ignored: {
		readonly warn: number;
		readonly other: number;
		readonly parseSkipped: number;
	};
}

interface MutableGroup {
	fp: string;
	event: LogEvent;
	count: number;
	firstTs?: string;
	lastTs?: string;
	fatal: boolean;
}

// 후보는 app 로그 error 와 nginx 5xx 뿐이다.
function isCandidate(event: LogEvent): boolean {
	return (
		event.level === "error" ||
		(event.level === "nginx" && (event.status ?? 0) >= 500)
	);
}

function byPriority(a: Group, b: Group): number {
	if (a.fatal !== b.fatal) {
		return a.fatal ? -1 : 1;
	}
	if (a.count !== b.count) {
		return b.count - a.count;
	}
	return a.fp < b.fp ? -1 : a.fp > b.fp ? 1 : 0;
}

/** 줄들을 지문으로 묶고 등재 조건으로 가른다. 해시 맵 한 번 훑기라 O(줄 수)다. */
export function selectCandidates(
	lines: readonly ParsedLine[],
	options: { readonly minCount: number; readonly maxIssues: number },
): Selection {
	const groups = new Map<string, MutableGroup>();
	let warn = 0;
	let other = 0;
	let parseSkipped = 0;
	for (const line of lines) {
		if (line.record === undefined) {
			parseSkipped++;
			continue;
		}
		const event = toEvent(line);
		if (event === null) {
			other++;
			continue;
		}
		if (!isCandidate(event)) {
			if (event.level === "warn") {
				warn++;
			} else {
				other++;
			}
			continue;
		}
		const fp = fingerprintOf(event);
		const group = groups.get(fp);
		if (group === undefined) {
			groups.set(fp, {
				fp,
				event,
				count: 1,
				fatal: event.fatal,
				...(event.ts === undefined
					? {}
					: { firstTs: event.ts, lastTs: event.ts }),
			});
			continue;
		}
		group.count++;
		group.fatal ||= event.fatal;
		if (event.ts !== undefined) {
			if (group.firstTs === undefined || event.ts < group.firstTs) {
				group.firstTs = event.ts;
			}
			if (group.lastTs === undefined || event.ts > group.lastTs) {
				group.lastTs = event.ts;
			}
		}
	}
	const ordered = [...groups.values()].sort(byPriority);
	const eligible = ordered.filter(
		(g) => g.fatal || g.count >= options.minCount,
	);
	const belowMin = ordered.filter(
		(g) => !(g.fatal || g.count >= options.minCount),
	);
	return {
		post: eligible.slice(0, options.maxIssues),
		overflow: eligible.slice(options.maxIssues),
		belowMin,
		ignored: { warn, other, parseSkipped },
	};
}
