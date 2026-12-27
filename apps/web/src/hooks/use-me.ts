import { useQuery, useQueryClient } from "@tanstack/react-query";
import { browserApi } from "../lib/api.ts";
import { shouldRetryQuery } from "../lib/api-failure.ts";
import { fetchMe, ME_QUERY_KEY, type MeState, signOut } from "../lib/me.ts";

const STALE_MS = 5 * 60_000;
const LOCKED_POLL_MS = 60_000;

export function useMe(): {
	readonly state: MeState;
	readonly refresh: () => Promise<void>;
	readonly logout: () => Promise<boolean>;
} {
	const client = useQueryClient();
	const { data, isError } = useQuery({
		queryKey: ME_QUERY_KEY,
		queryFn: () => fetchMe(browserApi()),
		staleTime: STALE_MS,
		retry: shouldRetryQuery,
		// 쓰기 잠금이 풀리는 것을 알려면 잠긴 동안에만 다시 읽는다.
		refetchInterval: (query) =>
			query.state.data?.writeLocked === true ? LOCKED_POLL_MS : false,
	});
	// 데이터가 있으면 다시 읽기가 실패해도 그것을 계속 보인다.
	const state: MeState =
		data !== undefined
			? { status: "ready", me: data }
			: isError
				? { status: "error" }
				: { status: "loading" };
	return {
		state,
		refresh: () => client.invalidateQueries({ queryKey: ME_QUERY_KEY }),
		logout: () => signOut(browserApi()),
	};
}
