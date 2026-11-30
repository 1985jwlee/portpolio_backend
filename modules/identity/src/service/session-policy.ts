// 세션 수명 정책 — 만료 시각 계산과 갱신 판정. 시각은 인자로 받고 직접 읽지 않는다.
// 스켈레톤(S2-1): 수치(수명·갱신 간격)는 조립부가 넘긴다. 본문은 아직 없다.
import type { Instant } from "@pf/kernel";
import type { Session } from "../domain/session.ts";

export class SessionPolicy {
	readonly ttlMs: number;
	readonly touchIntervalMs: number;

	constructor(config: {
		readonly ttlMs: number;
		readonly touchIntervalMs: number;
	}) {
		this.ttlMs = config.ttlMs;
		this.touchIntervalMs = config.touchIntervalMs;
	}

	expiresAtFrom(_now: Instant): Instant {
		throw new Error("not implemented: S2-1 SessionPolicy.expiresAtFrom");
	}

	shouldTouch(_session: Session, _now: Instant): boolean {
		throw new Error("not implemented: S2-1 SessionPolicy.shouldTouch");
	}

	cookieMaxAgeSeconds(): number {
		throw new Error("not implemented: S2-1 SessionPolicy.cookieMaxAgeSeconds");
	}
}
