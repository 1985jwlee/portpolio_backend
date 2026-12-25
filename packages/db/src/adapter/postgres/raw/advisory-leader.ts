// raw SQL 레지스트리(ADR-025) — 리더 선출. 예약한 한 연결에 세션 단위 advisory 잠금을 걸고, 그 연결이 살아 있는 동안만 리더다.
// 키는 문자열 해시로 SQL 에서 만든다. 예약한 채로 풀을 닫으면 닫기가 기한까지 기다리므로 풀보다 먼저 `release` 한다.
import { type DbPool, handleOf } from "../../../pool.ts";

export interface AdvisoryLeader {
	/** 지금 리더인가를 DB 에 물어 돌려준다(결과를 저장해 두지 않는다). 질의가 실패하면 false 이고 다음 호출이 새로 예약한다. */
	tryLead(): Promise<boolean>;
	/** 잠금을 풀고 예약한 연결을 돌려준다. 쥔 것이 없으면 아무것도 하지 않는다. */
	release(): Promise<void>;
}

export function createAdvisoryLeader(
	pool: DbPool,
	name: string,
): AdvisoryLeader {
	const handle = handleOf(pool);
	if (!handle.ok) {
		throw handle.error;
	}
	const { client } = handle.value;
	let reserved: Bun.ReservedSQL | undefined;

	const giveBack = (): void => {
		const connection = reserved;
		reserved = undefined;
		try {
			connection?.release();
		} catch {
			// 이미 끊긴 연결이다 — 잠금은 서버가 연결과 함께 풀었다.
		}
	};

	return {
		async tryLead() {
			try {
				reserved ??= await client.reserve();
				const rows =
					await reserved`select pg_try_advisory_lock(hashtextextended(${name}, 0)) as locked`;
				return rows[0]?.locked === true;
			} catch {
				giveBack();
				return false;
			}
		},
		async release() {
			if (reserved === undefined) {
				return;
			}
			try {
				await reserved`select pg_advisory_unlock_all()`;
			} catch {
				// 끊긴 연결의 잠금은 이미 풀렸다.
			} finally {
				giveBack();
			}
		},
	};
}
