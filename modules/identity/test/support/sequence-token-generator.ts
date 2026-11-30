import { Result } from "@pf/kernel";
import { RawSessionToken } from "../../src/domain/raw-session-token";
import type { TokenGenerator } from "../../src/port/token-generator";

/** 미리 정한 43자 토큰을 차례로 낸다. 호출 횟수를 센다. */
export class SequenceTokenGenerator implements TokenGenerator {
	readonly #tokens: readonly string[];
	calls = 0;

	constructor(tokens: readonly string[]) {
		this.#tokens = tokens;
	}

	newToken(): RawSessionToken {
		const raw = this.#tokens[this.calls] ?? this.#tokens.at(-1);
		this.calls += 1;
		return Result.unwrapOrThrow(RawSessionToken.from(raw));
	}
}

/** 문자 하나를 43번 반복한 토큰. */
export const tokenText = (ch: string): string => ch.repeat(43);
