"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useRef, useState } from "react";
import { useCountdown } from "../hooks/use-countdown.ts";
import { useMe } from "../hooks/use-me.ts";
import { browserApi } from "../lib/api.ts";
import type { ApiFailure } from "../lib/api-failure.ts";
import { type Intent, intentFor } from "../lib/intent-key.ts";
import { nameRuleKey } from "../lib/name-rule.ts";
import { updateDisplayName } from "../lib/profile.ts";

/** 표시 이름 변경. 로그인이 끝나도 안내를 보여야 하므로 대화상자는 항상 마운트하고 여는 버튼만 감춘다. */
export function ProfileDialog({
	currentName,
	canOpen,
}: {
	currentName: string;
	canOpen: boolean;
}) {
	const t = useTranslations("profile");
	const rules = useTranslations("nameRules");
	const { refresh } = useMe();
	const dialog = useRef<HTMLDialogElement>(null);
	const intent = useRef<Intent<{ displayName: string }>>(undefined);
	const [name, setName] = useState("");
	const [saving, setSaving] = useState(false);
	const [failure, setFailure] = useState<ApiFailure | undefined>(undefined);
	const wait = useCountdown(failure);

	const open = () => {
		setName(currentName);
		// 429 대기는 창이 남아 있는 동안 유지한다. 닫았다 다시 연다고 저장이 풀리면 서버 창 안에서 다시 나간다.
		setFailure((prev) => (prev?.status === 429 && wait > 0 ? prev : undefined));
		dialog.current?.showModal();
	};

	const save = async (event: FormEvent) => {
		event.preventDefault();
		if (saving || wait > 0) return;
		setSaving(true);
		setFailure(undefined);
		intent.current = intentFor(intent.current, { displayName: name }, () =>
			crypto.randomUUID(),
		);
		const result = await updateDisplayName(browserApi(), intent.current);
		setSaving(false);
		if (result.ok) {
			intent.current = undefined;
			await refresh();
			dialog.current?.close();
			return;
		}
		if (result.failure.code === "idempotency_key_reuse") {
			intent.current = undefined;
		}
		setFailure(result.failure);
		if (result.failure.status === 401) await refresh();
	};

	const message = (): string | undefined => {
		if (failure === undefined) return undefined;
		if (failure.code === "invalid_display_name") {
			return rules(nameRuleKey(failure.rule));
		}
		if (failure.status === 401) return t("loggedOut");
		if (failure.status === 429) return t("rate");
		if (failure.status === undefined || failure.status >= 500) {
			return t("unknown");
		}
		return t("failed");
	};
	const error = message();

	// 남은 초는 알림 영역 밖(버튼)에만 둔다 — 안에 두면 매초 다시 읽힌다.
	const saveLabel = (): string => {
		if (saving) return t("saving");
		return wait > 0 ? t("wait", { seconds: wait }) : t("save");
	};

	return (
		<>
			{canOpen ? (
				<button type="button" className="btn btn-ghost" onClick={open}>
					{t("open")}
				</button>
			) : null}
			<dialog ref={dialog} aria-labelledby="profile-title">
				<form className="stack" onSubmit={(event) => void save(event)}>
					<h2 id="profile-title">{t("title")}</h2>
					<div className="field">
						<label htmlFor="profile-name">{t("label")}</label>
						<input
							id="profile-name"
							className="input"
							value={name}
							onChange={(event) => {
								setName(event.target.value);
								if (failure?.code === "invalid_display_name") {
									setFailure(undefined);
								}
							}}
							aria-invalid={failure?.code === "invalid_display_name"}
							aria-describedby="profile-help profile-error"
						/>
						<p id="profile-help" className="help">
							{t("help")}
						</p>
						<p id="profile-error" className="err" role="alert">
							{error}
						</p>
					</div>
					<div className="row">
						<button
							type="submit"
							className="btn btn-primary"
							aria-disabled={saving || wait > 0}
						>
							{saveLabel()}
						</button>
						<button
							type="button"
							className="btn btn-secondary"
							onClick={() => dialog.current?.close()}
						>
							{t("cancel")}
						</button>
					</div>
				</form>
			</dialog>
		</>
	);
}
