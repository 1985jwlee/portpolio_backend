// 세션 토큰·불투명 문자열 생성 포트 — DB 표를 건드리지 않는다.
import type { RawSessionToken } from "../domain/session.ts";

export interface TokenGenerator {
	newToken(): RawSessionToken;
	newOpaque(bytes: number): string;
}
