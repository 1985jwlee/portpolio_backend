import { useInfiniteQuery } from "@tanstack/react-query";
import { browserApi } from "../lib/api.ts";
import { shouldRetryQuery } from "../lib/api-failure.ts";
import {
	ENTRIES_QUERY_KEY,
	fetchEntries,
	MAX_FOCUS_REFETCH_PAGES,
	REQUEST_TIMEOUT_MS,
} from "../lib/guestbook.ts";

export function useEntries() {
	return useInfiniteQuery({
		queryKey: ENTRIES_QUERY_KEY,
		queryFn: ({ pageParam, signal }) =>
			fetchEntries(
				browserApi(),
				pageParam,
				AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
			),
		initialPageParam: null as string | null,
		getNextPageParam: (last) => last.nextCursor,
		staleTime: 30_000,
		// 서버 렌더는 쿠키 없이 읽어 `isMine` 이 비어 있다.
		refetchOnMount: "always",
		refetchOnWindowFocus: (query) =>
			(query.state.data?.pages.length ?? 0) <= MAX_FOCUS_REFETCH_PAGES,
		retry: shouldRetryQuery,
	});
}
