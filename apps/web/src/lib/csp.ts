// 요청마다 새 nonce 로 CSP 를 만든다. 정본: docs/design/10-security.md 의 CSP 절.

/** 요청마다 새로 만드는 nonce — 암호학적 난수를 base64 로(헤더에 그대로 실릴 문자만). */
export function createNonce(): string {
	return Buffer.from(crypto.randomUUID()).toString("base64");
}

/** nonce 를 `script-src`·`style-src` 에 넣은 CSP 문자열. `unsafe-inline`·`unsafe-eval` 은 열지 않는다. */
export function buildCsp(nonce: string): string {
	return [
		"default-src 'self'",
		`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
		`style-src 'self' 'nonce-${nonce}'`,
		"img-src 'self' data:",
		"font-src 'self'",
		"connect-src 'self'",
		"base-uri 'self'",
		"form-action 'self'",
		"frame-ancestors 'none'",
		"object-src 'none'",
	].join("; ");
}
