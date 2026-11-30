// 로그인 후 돌아갈 경로 정화 — 오픈 리다이렉트를 막는다.
// 스켈레톤(S2-3): 본문은 아직 없다.
export class ReturnToSanitizer {
	sanitize(_raw: string | undefined): string {
		throw new Error("not implemented: S2-3 ReturnToSanitizer.sanitize");
	}
}
