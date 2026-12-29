// 훅이 post-memory 의 판단을 실제로 거치는지 본다. 서버 렌더에서 훅을 꺼내 부른다 — 화면 상태는 바뀌지 않지만
// 훅이 기억하는 값(ref)과 나가는 요청은 그대로다.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import {
	afterEdit,
	type PostState,
	usePostEntry,
} from "../src/hooks/use-post-entry.ts";
import { ME_QUERY_KEY } from "../src/lib/me.ts";

const user = (userId: string) => ({
	kind: "user" as const,
	userId,
	displayName: userId,
	isAdmin: false,
	writeLocked: false,
});
const guest = (name: string) => ({
	kind: "anonymous" as const,
	displayName: name,
	isAdmin: false,
	writeLocked: false,
});

type Answer = readonly [status: number, code: string];
let answers: Answer[] = [];
let posts: (string | null)[] = [];
let me: unknown;

const server = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	fetch: (request) => {
		if (new URL(request.url).pathname === "/api/me") {
			return me === undefined
				? new Response("", { status: 503 })
				: Response.json(me);
		}
		posts.push(request.headers.get("idempotency-key"));
		const [status, code] = answers[posts.length - 1] ?? [500, "extra"];
		return Response.json({ error: { code } }, { status });
	},
});
const realWindow = Reflect.get(globalThis, "window");

beforeAll(() => {
	Reflect.set(globalThis, "window", {
		location: { origin: `http://127.0.0.1:${server.port}` },
	});
});
afterAll(async () => {
	Reflect.set(globalThis, "window", realWindow);
	await server.stop(true);
});

type Post = ReturnType<typeof usePostEntry>;

function Probe({ take }: { take: (post: Post) => void }) {
	take(usePostEntry());
	return null;
}

function mount(first: unknown, script: Answer[]) {
	answers = script;
	posts = [];
	me = first;
	const client = new QueryClient();
	client.setQueryData(ME_QUERY_KEY, first);
	let post: Post | undefined;
	renderToStaticMarkup(
		<QueryClientProvider client={client}>
			<Probe
				take={(value) => {
					post = value;
				}}
			/>
		</QueryClientProvider>,
	);
	const hook = post as Post;
	return {
		submit: () => hook.submit({ body: "안녕" }),
		/** 서버와 캐시의 내 정보를 바꾼다. */
		become: (next: unknown) => {
			me = next;
			client.setQueryData(ME_QUERY_KEY, next);
		},
		/** 서버만 바꾼다 — 캐시는 옛 신분이다. */
		becomeOnServer: (next: unknown) => {
			me = next;
		},
	};
}

const LOST: Answer = [500, "internal_error"];
const EXPIRED: Answer = [401, "session_required"];

describe("usePostEntry", () => {
	test.each([
		["로그아웃", user("a"), guest("g1")],
		["다른 계정", user("a"), user("b")],
		["다른 손님", guest("g1"), guest("g2")],
	])("결과 모름 뒤 %s 이면 다시 보내지 않는다", async (_name, first, next) => {
		const hook = mount(first, [LOST]);
		await hook.submit();
		hook.becomeOnServer(next);
		await hook.submit();
		await hook.submit();
		expect(posts).toHaveLength(1);
	});

	test("결과 모름 뒤 같은 신분이면 같은 키로 다시 보낸다", async () => {
		const hook = mount(user("a"), [LOST, LOST]);
		await hook.submit();
		await hook.submit();
		expect(posts).toHaveLength(2);
		expect(posts[1]).toBe(posts[0] as string);
	});

	test("내 정보를 확인하지 못하면 다시 보내지 않고, 확인되면 보낸다", async () => {
		const hook = mount(user("a"), [LOST, LOST]);
		await hook.submit();
		hook.becomeOnServer(undefined);
		await hook.submit();
		expect(posts).toHaveLength(1);
		hook.becomeOnServer(user("a"));
		await hook.submit();
		expect(posts).toHaveLength(2);
	});

	test("409 뒤의 거절은 결과 모름을 남겨 다음 401 에서 다시 보내지 않는다", async () => {
		const hook = mount(guest("g1"), [
			[409, "request_in_progress"],
			[503, "write_locked"],
			EXPIRED,
		]);
		expect(await hook.submit()).toBe("rejected");
		expect(await hook.submit()).toBe("unknown");
		expect(posts).toHaveLength(3);
	});

	test("401 뒤 새 손님 세션으로 보낸 글은 그 세션이 기준이다", async () => {
		const hook = mount(guest("g1"), [EXPIRED, LOST, LOST]);
		// 401 뒤의 재조회는 관찰자가 없어 캐시를 직접 바꾼다.
		const first = hook.submit();
		hook.become(guest("g2"));
		await first;
		await hook.submit();
		expect(posts).toHaveLength(3);
	});
});

describe("afterEdit — 고친 칸의 거절만 거둔다 (#54)", () => {
	const rejected = (status: number, code: string): PostState => ({
		status: "rejected",
		failure: { status, code } as Extract<
			PostState,
			{ status: "rejected" }
		>["failure"],
	});

	test.each([
		["name", "invalid_display_name"],
		["body", "validation_failed"],
	] as const)("%s 칸의 %s 는 idle 이 된다", (field, code) => {
		expect(afterEdit(rejected(400, code), field)).toEqual({
			status: "idle",
			restarted: false,
		});
	});

	test.each([
		["name", 400, "validation_failed"],
		["body", 400, "invalid_display_name"],
		["name", 429, "rate_limited"],
		["body", 423, "write_locked"],
	] as const)("%s 를 고쳐도 %i %s 는 남는다", (field, status, code) => {
		const state = rejected(status, code);
		expect(afterEdit(state, field)).toBe(state);
	});
});
