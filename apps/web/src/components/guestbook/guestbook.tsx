"use client";

import { useTranslations } from "next-intl";
import { useClock } from "../../hooks/use-clock.ts";
import { useEntries } from "../../hooks/use-entries.ts";
import { useMe } from "../../hooks/use-me.ts";
import { usePostEntry } from "../../hooks/use-post-entry.ts";
import { ComposeForm } from "./compose-form.tsx";
import { PendingCard } from "./entry-card.tsx";
import { EntryList } from "./entry-list.tsx";

export function Guestbook({ renderedAt }: { renderedAt: number }) {
	const t = useTranslations("guestbook");
	const { state: me } = useMe();
	const entries = useEntries();
	const post = usePostEntry();
	const now = useClock(renderedAt);
	const { state } = post;
	const pending =
		state.status === "sending" || state.status === "unknown" ? (
			<PendingCard
				name={
					me.status === "ready" && me.me.kind === "user"
						? me.me.displayName
						: state.input.displayName
				}
				body={state.input.body}
				status={state.status === "sending" ? t("sending") : t("unsure")}
			/>
		) : null;
	return (
		<>
			<ComposeForm me={me} post={post} />
			<EntryList query={entries} sent={post.sent} pending={pending} now={now} />
		</>
	);
}
