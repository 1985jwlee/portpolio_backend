import { notFound } from "next/navigation";

// 없는 주소도 `[locale]` 안에서 그려야 nonce 가 붙고 번역된 문구가 나온다.
export default function Page() {
	notFound();
}
