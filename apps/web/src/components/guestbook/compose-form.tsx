import {
	DISPLAY_NAME_MAX_CHARS,
	ENTRY_BODY_MAX_CHARS,
} from "@pf/protocol/constants";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useCountdown } from "../../hooks/use-countdown.ts";
import type { usePostEntry } from "../../hooks/use-post-entry.ts";
import type { ApiFailure } from "../../lib/api-failure.ts";
import {
	checkBody,
	countBodyChars,
	type EntryInput,
	limitNotice,
	SIGNED_OUT,
} from "../../lib/guestbook.ts";
import type { MeState } from "../../lib/me.ts";
import { nameRuleKey } from "../../lib/name-rule.ts";
import { UserName } from "../user-name.tsx";

const BODY_ERRORS = {
	empty: "bodyEmpty",
	too_long: "bodyTooLong",
	too_many_lines: "bodyTooManyLines",
} as const;

export function ComposeForm({
	me,
	post,
}: {
	me: MeState;
	post: ReturnType<typeof usePostEntry>;
}) {
	const t = useTranslations("guestbook");
	const errors = useTranslations("errors");
	const rules = useTranslations("nameRules");
	const [name, setName] = useState("");
	const [body, setBody] = useState("");
	const [invalid, setInvalid] = useState<ReturnType<typeof checkBody>>();
	const { state } = post;
	const failure: ApiFailure | undefined =
		state.status === "rejected" || state.status === "unknown"
			? state.failure
			: undefined;
	const wait = useCountdown(failure);
	const user =
		me.status === "ready" && me.me.kind === "user" ? me.me : undefined;
	const locked = me.status === "ready" && me.me.writeLocked;
	const unsure = state.status === "unknown";
	const frozen = unsure || state.status === "sending";
	const rejected = state.status === "rejected" ? state.failure : undefined;
	const actions = useRef<HTMLDivElement>(null);
	const wasUnsure = useRef(unsure);

	// 결과 불명으로 오갈 때는 버튼이 교체돼 초점이 사라진다. 첫 렌더에서는 옮기지 않는다.
	useEffect(() => {
		if (wasUnsure.current === unsure) return;
		wasUnsure.current = unsure;
		if (document.activeElement === document.body) {
			actions.current?.querySelector("button")?.focus();
		}
	}, [unsure]);

	const send = async (input: EntryInput) => {
		if ((await post.submit(input)) === "posted") {
			setName("");
			setBody("");
		}
	};

	const onSubmit = (event: FormEvent) => {
		event.preventDefault();
		// 결과를 모를 때는 전용 버튼으로만 보낸다.
		if (frozen || locked || wait > 0 || me.status === "loading") return;
		const problem = checkBody(body);
		setInvalid(problem);
		if (problem !== undefined) return;
		void send({
			body,
			...(user === undefined && name !== "" && { displayName: name }),
		});
	};

	const nameError =
		rejected?.code === "invalid_display_name"
			? rules(nameRuleKey(rejected.rule))
			: undefined;
	const bodyError =
		invalid !== undefined
			? errors(BODY_ERRORS[invalid])
			: rejected?.code === "validation_failed"
				? errors("bodyInvalid")
				: undefined;

	const lockedText = (reason: string | undefined) =>
		reason === undefined
			? errors("locked")
			: errors("lockedReason", { reason });

	const generalError = (): string | undefined => {
		if (rejected === undefined) {
			return locked
				? lockedText(me.status === "ready" ? me.me.writeLockReason : undefined)
				: undefined;
		}
		if (nameError !== undefined || rejected.code === "validation_failed") {
			return undefined;
		}
		if (rejected.code === "write_locked") {
			// 거절 뒤 다시 읽은 내 정보에서 잠금이 풀렸으면 지난 문구를 지운다.
			return me.status === "ready" && !locked
				? undefined
				: lockedText(rejected.reason);
		}
		if (rejected.code === SIGNED_OUT) return errors("signedOut");
		if (rejected.status === 429) return errors("rate");
		if (rejected.status === 401) return errors("session");
		return errors("generic");
	};

	const submitLabel = (): string => {
		if (state.status === "sending") return t("sending");
		return wait > 0 ? t("wait", { seconds: wait }) : t("submit");
	};

	// 401 뒤에는 키의 범위(행위자)가 달라질 수 있어 "한 번만 저장"을 약속하지 않는다.
	const canResend = state.status === "unknown" && state.failure.status !== 401;
	const count = countBodyChars(body);
	const notice = limitNotice(count);

	return (
		<form
			className="card stack"
			aria-label={t("formLabel")}
			onSubmit={onSubmit}
			noValidate
		>
			{user === undefined ? (
				<div className="field">
					<label htmlFor="entry-name">{t("nameLabel")}</label>
					<input
						id="entry-name"
						className="input"
						value={name}
						readOnly={frozen}
						onChange={(event) => {
							setName(event.target.value);
							post.edited("name");
						}}
						placeholder={`2–${DISPLAY_NAME_MAX_CHARS}`}
						aria-invalid={nameError !== undefined}
						aria-describedby="entry-name-help entry-name-error"
					/>
					<p id="entry-name-help" className="help">
						{t("nameHelp")}
					</p>
					<p id="entry-name-error" className="err" role="alert">
						{nameError}
					</p>
				</div>
			) : (
				<p className="row">
					<span className="label">{t("signedInAs")}</span>
					<UserName name={user.displayName} />
				</p>
			)}
			<div className="field">
				<label htmlFor="entry-body">{t("bodyLabel")}</label>
				<textarea
					id="entry-body"
					className="textarea"
					dir="auto"
					value={body}
					readOnly={frozen}
					onChange={(event) => {
						setBody(event.target.value);
						setInvalid(undefined);
						post.edited("body");
					}}
					aria-invalid={bodyError !== undefined || notice === "overLimit"}
					aria-describedby="entry-body-count entry-body-error"
				/>
				<p
					id="entry-body-count"
					className={notice === "overLimit" ? "counter err" : "counter"}
				>
					{t("counter", { count, max: ENTRY_BODY_MAX_CHARS })}
				</p>
				<p className="sr-only" role="status">
					{notice === undefined ? "" : t(notice)}
				</p>
				<p id="entry-body-error" className="err" role="alert">
					{bodyError}
				</p>
			</div>
			<p className="help">{t("notice")}</p>
			<p className="err" role="alert">
				{generalError()}
			</p>
			<div ref={actions} className="stack">
				{state.status === "unknown" ? (
					<>
						<p className="help" role="alert">
							{t("unsure")}. {t(canResend ? "unsureHelp" : "unsureSession")}
						</p>
						{state.failure.traceId === undefined ? null : (
							<p className="help">
								{t("traceId", { id: state.failure.traceId })}
							</p>
						)}
						<div className="row">
							{canResend ? (
								<button
									type="button"
									className="btn btn-primary"
									aria-disabled={wait > 0}
									onClick={() => {
										if (wait > 0) return;
										void send(state.input);
									}}
								>
									{wait > 0 ? t("resendWait", { seconds: wait }) : t("resend")}
								</button>
							) : null}
							<button
								type="button"
								className="btn btn-secondary"
								aria-disabled={wait > 0}
								onClick={() => {
									if (wait > 0) return;
									post.restart();
								}}
							>
								{t("restart")}
							</button>
						</div>
					</>
				) : (
					<button
						type="submit"
						className="btn btn-primary"
						aria-disabled={
							frozen || locked || wait > 0 || me.status === "loading"
						}
					>
						{submitLabel()}
					</button>
				)}
			</div>
			{state.status === "idle" && state.restarted ? (
				<p className="help" role="status">
					{t("restartWarning")}
				</p>
			) : null}
			<p className="help" role="status">
				{state.status === "posted" ? t("posted") : ""}
			</p>
		</form>
	);
}
