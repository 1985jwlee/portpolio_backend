import { notFound } from "next/navigation";

// 없는 주소도 `[locale]` 안에서 그려야 nonce 가 붙고 번역된 문구가 나온다.
// 메타데이터에서도 던져야 스크립트가 돈 뒤에도 404 제목이 남는다.
export function generateMetadata(): never {
	notFound();
}

export default function Page() {
	notFound();
}
