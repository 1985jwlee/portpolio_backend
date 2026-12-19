// 컨테이너 헬스체크용. 요청마다 평가되게 동적으로 둔다.
export const dynamic = "force-dynamic";

export function GET(): Response {
	return new Response("ok", { status: 200 });
}
