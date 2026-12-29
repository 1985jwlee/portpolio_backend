import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { browserApi } from "../lib/api.ts";
import {
	type ApiFailure,
	ApiRequestError,
	networkFailure,
} from "../lib/api-failure.ts";
import {
	ENTRIES_QUERY_KEY,
	type Entry,
	type EntryInput,
	type PostOutcome,
	postEntry,
} from "../lib/guestbook.ts";
import { type Intent, intentFor } from "../lib/intent-key.ts";
import { fetchMe, ME_QUERY_KEY, type Me } from "../lib/me.ts";
import {
	type Attempt,
	actorOf,
	afterRefresh,
	attemptFor,
	HELD_BACK,
	type Remembered,
	rememberAfter,
} from "../lib/post-memory.ts";

export type PostState =
	| { readonly status: "idle"; readonly restarted: boolean }
	| { readonly status: "sending"; readonly input: EntryInput }
	| {
			readonly status: "unknown";
			readonly input: EntryInput;
			readonly failure: ApiFailure;
	  }
	| { readonly status: "rejected"; readonly failure: ApiFailure }
	| { readonly status: "posted" };

const REJECTION_CODE = {
	name: "invalid_display_name",
	body: "validation_failed",
} as const;

/** 고친 칸의 거절만 거둔다 — 429·401·잠금 안내는 입력을 고쳐도 남아야 한다. */
export function afterEdit(state: PostState, field: "name" | "body"): PostState {
	return state.status === "rejected" &&
		state.failure.code === REJECTION_CODE[field]
		? { status: "idle", restarted: false }
		: state;
}

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 글 작성 상태 — 한 번에 하나만 보낸다. */
export function usePostEntry() {
	const client = useQueryClient();
	const [state, setState] = useState<PostState>({
		status: "idle",
		restarted: false,
	});
	const [sent, setSent] = useState<readonly Entry[]>([]);
	// "새로 쓰기" 뒤에도 남긴다 — 입력을 고치지 않고 내면 같은 키여야 한다.
	const last = useRef<Remembered>(undefined);
	const busy = useRef(false);

	const settle = (attempt: Attempt, outcome: PostOutcome) => {
		const { intent } = attempt;
		last.current = rememberAfter(attempt, outcome);
		if (outcome.kind === "posted") {
			setSent((entries) => [outcome.entry, ...entries]);
			setState({ status: "posted" });
			return;
		}
		const { failure } = outcome;
		if (outcome.kind === "unknown") {
			setState({ status: "unknown", input: intent.input, failure });
			// 저장됐는지 모르는 채 목록을 보라고 안내하므로 목록을 다시 읽는다.
			void client.invalidateQueries({ queryKey: ENTRIES_QUERY_KEY });
			return;
		}
		setState({ status: "rejected", failure });
		if (failure.code === "write_locked") {
			client.setQueryData<Me>(ME_QUERY_KEY, (me) =>
				me === undefined
					? me
					: {
							...me,
							writeLocked: true,
							...(failure.reason !== undefined && {
								writeLockReason: failure.reason,
							}),
						},
			);
			void client.invalidateQueries({ queryKey: ME_QUERY_KEY });
		}
	};

	const currentActor = () => actorOf(client.getQueryData<Me>(ME_QUERY_KEY));

	/** 내 정보를 지금 다시 읽는다. 읽지 못하면 던진다 — 캐시의 옛 신분으로 판단하지 않는다. */
	const fetchActor = async () => {
		await client.cancelQueries({ queryKey: ME_QUERY_KEY });
		return actorOf(
			await client.fetchQuery({
				queryKey: ME_QUERY_KEY,
				queryFn: () => fetchMe(browserApi()),
				staleTime: 0,
				// 오프라인이면 멈춰 기다리지 않고 바로 실패한다.
				networkMode: "always",
			}),
		);
	};

	const send = async (intent: Intent<EntryInput>): Promise<PostOutcome> => {
		const previous = last.current;
		// 저장됐을 수 있는 키를 다시 낼 때만 신분을 새로 확인한다.
		const resending = previous?.intent === intent && previous.mayBeSaved;
		let now: string | undefined;
		try {
			now = resending ? await fetchActor() : currentActor();
		} catch (error) {
			const failure =
				error instanceof ApiRequestError ? error.failure : networkFailure();
			const outcome: PostOutcome = { kind: "unknown", failure };
			settle(attemptFor(previous, intent, undefined), outcome);
			return outcome;
		}
		let attempt = attemptFor(previous, intent, now);
		const outcome = attempt.send
			? await postEntry(browserApi(), intent, attempt.mayBeSaved, {
					refreshSession: async () => {
						await client.refetchQueries({ queryKey: ME_QUERY_KEY });
						const next = afterRefresh(attempt, currentActor());
						attempt = next ?? attempt;
						return next !== undefined;
					},
					sleep,
				})
			: HELD_BACK;
		settle(attempt, outcome);
		return outcome;
	};

	const submit = async (input: EntryInput): Promise<PostOutcome["kind"]> => {
		if (busy.current) return "unknown";
		busy.current = true;
		const intent = intentFor(last.current?.intent, input, () =>
			crypto.randomUUID(),
		);
		setState({ status: "sending", input });
		const outcome = await send(intent);
		busy.current = false;
		return outcome.kind;
	};

	/** 결과 확정을 포기하고 새로 쓴다 — 목록을 다시 읽어 저장됐는지 볼 수 있게 한다. */
	const restart = () => {
		setState({ status: "idle", restarted: true });
		// 세션이 끝난 채면 같은 입력은 계속 401 이다. 내 정보를 다시 읽어 지금의 신분을 보인다.
		void client.invalidateQueries({ queryKey: ME_QUERY_KEY });
		void client.invalidateQueries({ queryKey: ENTRIES_QUERY_KEY });
	};

	const edited = (field: "name" | "body") => {
		setState((current) => afterEdit(current, field));
	};

	return { state, sent, submit, restart, edited };
}
