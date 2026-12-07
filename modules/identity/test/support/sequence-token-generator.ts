import { PermanentError, Result } from "@pf/kernel";
import { RawSessionToken } from "../../src/domain/raw-session-token";
import type { TokenGenerator } from "../../src/port/token-generator";

const MAX_OPAQUE_BYTES = 65_536;

/** 미리 정한 43자 토큰·불투명 값을 차례로 낸다. 호출 횟수를 센다. 목록이 비면 마지막 값을 되풀이한다. */
export class SequenceTokenGenerator implements TokenGenerator {
	readonly #tokens: readonly string[];
	readonly #opaques: readonly string[];
	calls = 0;
	opaqueCalls = 0;

	constructor(tokens: readonly string[], opaques: readonly string[] = ["o"]) {
		this.#tokens = tokens;
		this.#opaques = opaques;
	}

	newToken(): RawSessionToken {
		const raw = this.#tokens[this.calls] ?? this.#tokens.at(-1);
		this.calls += 1;
		return Result.unwrapOrThrow(RawSessionToken.from(raw));
	}

	newOpaque(bytes: number): string {
		// 실제 구현(`NodeTokenGenerator`)과 같은 인자 규칙 — 대역만 느슨하면 잘못된 호출이 시험에서만 통과한다.
		if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_OPAQUE_BYTES) {
			throw new PermanentError({
				message: `불투명 값의 바이트 수는 1 이상 ${MAX_OPAQUE_BYTES} 이하의 정수여야 한다: ${bytes}`,
			});
		}
		const value =
			this.#opaques[this.opaqueCalls] ?? this.#opaques.at(-1) ?? "o";
		this.opaqueCalls += 1;
		return value;
	}
}

/** 문자 하나를 43번 반복한 토큰. */
export const tokenText = (ch: string): string => ch.repeat(43);
