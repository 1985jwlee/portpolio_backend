// 쿠키 지시 — usecase 가 돌려주고 조립부(라우트)가 Set-Cookie 로 옮긴다. 속성(Secure·Path)은 조립부 몫이다.
export type CookieSpec = {
	readonly name: string;
	readonly value: string;
	readonly maxAgeSeconds: number;
};
