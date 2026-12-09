// 시험 지원 코드 `fixtureDates()` 의 계약 시험 — 값(2026-12, UTC)·선후 관계·인스턴스 독립.
import { afterAll, describe, expect, test } from "bun:test";
import { DAY_MS, fixtureDates, HOUR_MS } from "../support/builders";

const MINUTE_MS = 60 * 1000;

// 이 파일이 시작할 때의 실행 시간대 — 시간대를 바꾸는 시험이 뒤에 도는 시험으로 새지 않았는지 끝에서 대조한다.
const START_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const START_OFFSET = new Date(2026, 11, 3).getTimezoneOffset();

describe("fixtureDates", () => {
	afterAll(() => {
		expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(START_ZONE);
		expect(new Date(2026, 11, 3).getTimezoneOffset()).toBe(START_OFFSET);
	});

	test("값은 2026-12 의 고정 UTC 시각이다(월 인덱스 0 기반 넘침·시간대 의존이 없다)", () => {
		const d = fixtureDates();
		expect(d.createdAt.toISOString()).toBe("2026-12-03T15:46:40.000Z");
		expect(d.lastSeenAt.toISOString()).toBe("2026-12-03T15:56:40.000Z");
		expect(d.expiresAt.toISOString()).toBe("2026-12-03T16:46:40.000Z");
		expect(d.lastLoginAt.toISOString()).toBe("2026-12-08T15:46:40.000Z");
		// 12월은 UTC 월 인덱스 11 이다 — 12 로 쓰면 다음 해 1월이 된다.
		expect(d.createdAt.getUTCFullYear()).toBe(2026);
		expect(d.createdAt.getUTCMonth()).toBe(11);
	});

	test("실행 시간대를 바꿔도 네 값 모두 같은 UTC 값이다(시험이 UTC 러너에서 돌아도 로컬 생성자 회귀를 잡는다)", () => {
		// `bun test` 는 TZ 를 지정하지 않으면 process.env.TZ 가 undefined 인 채로 UTC 로 돈다. 그때 `delete` 로
		// 복원하면 원래(UTC)가 아니라 시스템 시간대로 바뀌어 뒤에 도는 시험으로 새므로, 실효 시간대 이름으로 되돌린다.
		const prev = process.env.TZ;
		const effective = Intl.DateTimeFormat().resolvedOptions().timeZone;
		try {
			for (const tz of [
				"UTC",
				"Asia/Seoul",
				"America/Los_Angeles",
				"Pacific/Kiritimati",
				"Pacific/Pago_Pago",
			]) {
				process.env.TZ = tz;
				const d = fixtureDates();
				expect(d.createdAt.toISOString()).toBe("2026-12-03T15:46:40.000Z");
				expect(d.lastSeenAt.toISOString()).toBe("2026-12-03T15:56:40.000Z");
				expect(d.expiresAt.toISOString()).toBe("2026-12-03T16:46:40.000Z");
				expect(d.lastLoginAt.toISOString()).toBe("2026-12-08T15:46:40.000Z");
			}
		} finally {
			process.env.TZ = prev ?? effective;
		}
	});

	test("선후 관계와 간격이 유지된다", () => {
		const d = fixtureDates();
		const created = d.createdAt.getTime();
		expect(d.lastSeenAt.getTime() - created).toBe(10 * MINUTE_MS);
		expect(d.expiresAt.getTime() - created).toBe(HOUR_MS);
		expect(d.lastLoginAt.getTime() - created).toBe(5 * DAY_MS);
		expect(created).toBeLessThan(d.lastSeenAt.getTime());
		expect(d.lastSeenAt.getTime()).toBeLessThan(d.expiresAt.getTime());
	});

	test("호출마다 새 인스턴스라 한 곳을 바꿔도 다른 호출에 번지지 않는다", () => {
		const a = fixtureDates();
		const b = fixtureDates();
		expect(a.createdAt).not.toBe(b.createdAt);
		const before = b.createdAt.getTime();
		a.createdAt.setTime(0);
		expect(b.createdAt.getTime()).toBe(before);
		expect(fixtureDates().createdAt.getTime()).toBe(before);
	});
});
