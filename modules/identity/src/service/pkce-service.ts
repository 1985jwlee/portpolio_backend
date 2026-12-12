// PKCE(RFC 7636) challenge 계산. verifier 는 호출자가 TokenGenerator 로 만든다(32바이트 base64url = 43자, §4.1 규격 안).
// Web Crypto 가 비동기라 Promise 를 돌려준다.
const textEncoder = new TextEncoder();

export class PkceService {
	/** `base64url(SHA-256(ASCII(verifier)))` — 패딩 없음(§4.2). */
	async challengeOf(verifier: string): Promise<string> {
		const digest = await crypto.subtle.digest(
			"SHA-256",
			textEncoder.encode(verifier),
		);
		return Buffer.from(digest).toString("base64url");
	}
}
