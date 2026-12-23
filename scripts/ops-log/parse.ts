// 로그 줄 하나를 구조로 푼다. 입력은 `pfc logs` 출력(`<서비스>-<n>  | ` 접두 + JSON 한 줄)이거나 접두 없는 JSON 줄이다.
import { maskText } from "./mask.ts";

export type LogRecord = Readonly<Record<string, unknown>>;

export interface ParsedLine {
	readonly source: "app" | "nginx" | "other";
	readonly service?: string;
	/** JSON 으로 풀린 줄만 있다. 없으면 JSON 이 아닌 줄이다. */
	readonly record?: LogRecord;
}

/** 이슈 후보 한 건. 모든 문자열 필드는 마스킹을 거쳤고, 시각은 형식을 검증한 것만 남는다. */
export interface LogEvent {
	readonly app: string;
	readonly level: "error" | "warn" | "info" | "debug" | "nginx";
	readonly msg: string;
	readonly errCode?: string;
	readonly errKind?: string;
	readonly path?: string;
	readonly status?: number;
	readonly ts?: string;
	/** 스택 앞 5프레임(마스킹됨). unexpected 오류에만 있다. */
	readonly stack: readonly string[];
	/** 1회만으로 등재하는 치명 오류(`err.kind=unexpected` 또는 `startup failed`). */
	readonly fatal: boolean;
}

const COMPOSE_PREFIX = /^([A-Za-z0-9_.-]+?)-\d+\s+\|\s?/;
const ISO_TS = /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})?$/;
const STACK_FRAMES = 5;

/** 줄 하나를 푼다. JSON 이 아니면 `other`(record 없음). */
export function parseLine(line: string): ParsedLine {
	let text = line.trim();
	let service: string | undefined;
	const prefix = COMPOSE_PREFIX.exec(text);
	if (prefix) {
		service = prefix[1];
		text = text.slice(prefix[0].length);
	}
	if (!text.startsWith("{")) {
		return { source: "other" };
	}
	let record: unknown;
	try {
		record = JSON.parse(text);
	} catch {
		return { source: "other" };
	}
	if (typeof record !== "object" || record === null || Array.isArray(record)) {
		return { source: "other" };
	}
	const rec = record as LogRecord;
	const base = service === undefined ? {} : { service };
	if ("level" in rec && "msg" in rec) {
		return { source: "app", ...base, record: rec };
	}
	if ("status" in rec && "uri" in rec && "rid" in rec) {
		return { source: "nginx", ...base, record: rec };
	}
	return { source: "other", ...base, record: rec };
}

function str(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

// 로그 필드는 평평한 키(`err.code`)로 오지만 중첩 객체(`err: { code }`)도 받는다.
function errField(rec: LogRecord, name: string): string | undefined {
	const flat = str(rec[`err.${name}`]);
	if (flat !== undefined) {
		return flat;
	}
	const nested = rec["err"];
	if (typeof nested === "object" && nested !== null) {
		return str((nested as LogRecord)[name]);
	}
	return undefined;
}

function oneLine(text: string): string {
	return maskText(text).replace(/\s+/g, " ").trim();
}

function stackFrames(raw: string | undefined): string[] {
	if (raw === undefined) {
		return [];
	}
	return raw
		.split("\n")
		.map((l) => l.trim())
		.filter((l) => l.startsWith("at "))
		.slice(0, STACK_FRAMES)
		.map(oneLine);
}

function validTs(value: unknown): string | undefined {
	const ts = str(value);
	return ts !== undefined && ISO_TS.test(ts) ? ts : undefined;
}

/** 이슈 후보로 볼 수 있는 줄(app error · nginx 5xx · 그 밖의 수준)을 이벤트로 바꾼다. 해석할 수 없으면 null. */
export function toEvent(parsed: ParsedLine): LogEvent | null {
	const rec = parsed.record;
	if (rec === undefined) {
		return null;
	}
	const ts = validTs(rec["ts"]);
	const tsPart = ts === undefined ? {} : { ts };
	if (parsed.source === "nginx") {
		const status =
			typeof rec["status"] === "number" ? rec["status"] : undefined;
		if (status === undefined) {
			return null;
		}
		const uri = str(rec["uri"]);
		return {
			app: "nginx",
			level: "nginx",
			msg: `HTTP ${status}`,
			status,
			...(uri === undefined ? {} : { path: oneLine(uri) }),
			...tsPart,
			stack: [],
			fatal: false,
		};
	}
	if (parsed.source !== "app") {
		return null;
	}
	const level = str(rec["level"]);
	if (
		level !== "error" &&
		level !== "warn" &&
		level !== "info" &&
		level !== "debug"
	) {
		return null;
	}
	const msg = oneLine(str(rec["msg"]) ?? "");
	const errKind = errField(rec, "kind");
	const errCode = errField(rec, "code");
	// 요청 로그는 라우트 템플릿을 `route` 로 싣는다. `path` 는 그 전 형식의 줄이다.
	const path = str(rec["route"]) ?? str(rec["path"]);
	const stack =
		errKind === "unexpected" ? stackFrames(errField(rec, "stack")) : [];
	return {
		app: oneLine(str(rec["app"]) ?? parsed.service ?? "unknown"),
		level,
		msg,
		...(errCode === undefined ? {} : { errCode: oneLine(errCode) }),
		...(errKind === undefined ? {} : { errKind: oneLine(errKind) }),
		...(path === undefined ? {} : { path: oneLine(path) }),
		...tsPart,
		stack,
		fatal: errKind === "unexpected" || /startup failed/i.test(msg),
	};
}
