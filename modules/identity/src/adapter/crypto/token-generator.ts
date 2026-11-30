// 세션 토큰 생성기 — 암호학적 난수로 만든다.
// 스켈레톤(S2-1): 본문은 아직 없다.
import type { RawSessionToken } from "../../domain/raw-session-token";
import type { TokenGenerator } from "../../port/token-generator.ts";

export class NodeTokenGenerator implements TokenGenerator {
	newToken(): RawSessionToken {
		throw new Error("not implemented: S2-1 NodeTokenGenerator.newToken");
	}

	newOpaque(_bytes: number): string {
		throw new Error("not implemented: S2-1 NodeTokenGenerator.newOpaque");
	}
}
