// 시험용 GitHub 클라이언트 — 정한 결과를 돌려주거나 정한 오류를 던진다. 호출 횟수와 호출 시점의 부가 정보를 기록한다.
import { GithubUnavailableError } from "../../src/domain/errors";
import type {
	AccessToken,
	GithubClient,
	GithubProfile,
} from "../../src/port/github-client";

export type FakeGithubOptions = {
	readonly exchangeError?: Error;
	readonly profileError?: Error;
	readonly profile?: GithubProfile;
	/** 호출될 때마다 불리는 관찰 훅 — "외부 호출 중 열린 tx 가 없다" 같은 단언에 쓴다. */
	readonly onCall?: (what: "exchange" | "fetchProfile") => void;
	/** 그 호출은 받은 신호가 중단될 때까지 기다렸다가 `GithubUnavailableError` 로 거부한다 — 실제 어댑터가 중단된 fetch 에서 하는 동작이다. */
	readonly hangUntilAbort?: "exchange" | "fetchProfile";
};

export const DEFAULT_PROFILE: GithubProfile = {
	id: 583231n,
	login: "octocat",
	avatarUrl: "https://example.test/a.png",
};

export class FakeGithubClient implements GithubClient {
	readonly #options: FakeGithubOptions;
	exchangeCalls: { code: string; verifier: string }[] = [];
	profileCalls = 0;
	/** 두 메서드가 받은 신호를 호출 순서대로 기록한다. */
	signals: AbortSignal[] = [];

	constructor(options: FakeGithubOptions = {}) {
		this.#options = options;
	}

	async exchange(
		code: string,
		verifier: string,
		signal: AbortSignal,
	): Promise<AccessToken> {
		this.#options.onCall?.("exchange");
		this.exchangeCalls.push({ code, verifier });
		this.signals.push(signal);
		await this.#hangIfAsked("exchange", signal);
		if (this.#options.exchangeError !== undefined) {
			throw this.#options.exchangeError;
		}
		return { value: "gho_TOKEN-SENTINEL" };
	}

	async fetchProfile(
		_token: AccessToken,
		signal: AbortSignal,
	): Promise<GithubProfile> {
		this.#options.onCall?.("fetchProfile");
		this.profileCalls += 1;
		this.signals.push(signal);
		await this.#hangIfAsked("fetchProfile", signal);
		if (this.#options.profileError !== undefined) {
			throw this.#options.profileError;
		}
		return this.#options.profile ?? DEFAULT_PROFILE;
	}

	async #hangIfAsked(
		what: "exchange" | "fetchProfile",
		signal: AbortSignal,
	): Promise<void> {
		if (this.#options.hangUntilAbort !== what) {
			return;
		}
		await new Promise<void>((_resolve, reject) => {
			const fail = () => reject(new GithubUnavailableError());
			if (signal.aborted) {
				fail();
				return;
			}
			signal.addEventListener("abort", fail, { once: true });
		});
	}
}
