import {
	dehydrate,
	HydrationBoundary,
	QueryClient,
} from "@tanstack/react-query";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { Guestbook } from "../../../components/guestbook/guestbook.tsx";
import { ApiRequestError } from "../../../lib/api-failure.ts";
import { ENTRIES_QUERY_KEY, fetchEntries } from "../../../lib/guestbook.ts";
import { serverApi } from "../../../server/api.ts";
import { logRequestId } from "../../../server/forward.ts";

const PREFETCH_TIMEOUT_MS = 2_000;

export async function generateMetadata() {
	const t = await getTranslations("guestbook");
	return { title: t("title") };
}

export default async function GuestbookPage() {
	const t = await getTranslations("guestbook");
	const requestId = (await headers()).get("x-request-id");
	// 함수 안에서 만든다 — 모듈 전역이면 방문자 사이에 캐시가 섞인다.
	const client = new QueryClient();
	// 쿠키를 넘기지 않는다 — 서버 컴포넌트는 api 의 갱신 쿠키를 브라우저에 전하지 못한다.
	// 실패하면 캐시를 넘기지 않아 불러오는 중 자리가 그려지고 브라우저 조회가 이어받는다.
	await client.prefetchInfiniteQuery({
		queryKey: ENTRIES_QUERY_KEY,
		initialPageParam: null as string | null,
		getNextPageParam: (last) => last.nextCursor,
		retry: false,
		queryFn: async () => {
			try {
				return await fetchEntries(
					serverApi(),
					null,
					AbortSignal.timeout(PREFETCH_TIMEOUT_MS),
				);
			} catch (error) {
				console.error(
					JSON.stringify({
						ts: new Date().toISOString(),
						level: "error",
						msg: "guestbook prefetch failed",
						app: "web",
						route: "/[locale]/guestbook",
						req_id: logRequestId(requestId),
						error: error instanceof Error ? error.name : typeof error,
						"err.code":
							error instanceof ApiRequestError ? error.failure.code : undefined,
					}),
				);
				throw error;
			}
		},
	});
	const renderedAt = Date.now();
	return (
		<div className="stack">
			<h1>{t("title")}</h1>
			<HydrationBoundary state={dehydrate(client)}>
				<Guestbook renderedAt={renderedAt} />
			</HydrationBoundary>
		</div>
	);
}
