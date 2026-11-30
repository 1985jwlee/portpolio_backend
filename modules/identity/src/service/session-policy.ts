import { type Instant, Result, ValidationError } from "@pf/kernel";
import type { Session } from "../domain/session";

const DAY_MS = 24 * 60 * 60 * 1000;
// 마지막 사용 후 이 시간이 지나야 세션을 갱신한다(F10 §6 — 요청마다 쓰지 않으려는 설계 값).
const TOUCH_INTERVAL_MS = 60 * 60 * 1000;

/** 세션 수명·갱신 규칙. 시계를 읽지 않고 호출자가 넘긴 `now` 로만 계산한다. */
export class SessionPolicy {
	readonly ttlMs: number;
	readonly touchIntervalMs: number = TOUCH_INTERVAL_MS;
	/** 쿠키 `Max-Age`(초). */
	readonly cookieMaxAgeSeconds: number;

	private constructor(ttlDays: number) {
		this.ttlMs = ttlDays * DAY_MS;
		this.cookieMaxAgeSeconds = this.ttlMs / 1000;
	}

	/** 일 수는 1 이상의 정수여야 한다 — 0·음수 설정이 발급 즉시 만료되는 세션을 만들지 못하게 막는다. */
	static create(ttlDays: number): Result<SessionPolicy, ValidationError> {
		if (Number.isInteger(ttlDays) && ttlDays >= 1) {
			return Result.ok(new SessionPolicy(ttlDays));
		}
		return Result.err(
			new ValidationError({
				message: "세션 수명(일)은 1 이상의 정수여야 한다",
				details: { ttlDays },
			}),
		);
	}

	expiresAtFrom(now: Instant): Instant {
		return new Date(now.getTime() + this.ttlMs);
	}

	shouldTouch(session: Session, now: Instant): boolean {
		return session.needsTouch(now, this.touchIntervalMs);
	}
}
