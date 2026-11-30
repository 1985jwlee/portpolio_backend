// PKCE(RFC 7636) verifier·challenge 계산. 난수는 바이트 인자로 받는다.
// 스켈레톤(S2-3): 본문은 아직 없다. challenge 는 Web Crypto 가 비동기라 Promise 를 돌려준다.
export class PkceService {
	newVerifier(_bytes: Uint8Array): string {
		throw new Error("not implemented: S2-3 PkceService.newVerifier");
	}

	async challengeOf(_verifier: string): Promise<string> {
		throw new Error("not implemented: S2-3 PkceService.challengeOf");
	}
}
