import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { useEntries } from "../../hooks/use-entries.ts";
import { type Entry, mergeEntries } from "../../lib/guestbook.ts";
import { EntryCard } from "./entry-card.tsx";

export function EntryList({
	query,
	sent,
	pending,
	now,
}: {
	query: ReturnType<typeof useEntries>;
	sent: readonly Entry[];
	pending: ReactNode;
	now: number;
}) {
	const t = useTranslations("guestbook");
	const loaded = query.data !== undefined;
	const entries = mergeEntries(sent, query.data?.pages ?? []);
	return (
		<section
			className="stack"
			aria-label={t("listLabel")}
			aria-busy={query.isPending}
		>
			{query.isRefetchError ? (
				<div className="row" role="alert">
					<span className="err">{t("refreshFailed")}</span>
					<button
						type="button"
						className="btn btn-secondary"
						onClick={() => void query.refetch()}
					>
						{t("reload")}
					</button>
				</div>
			) : null}
			{pending}
			{entries.map((entry) => (
				<EntryCard key={entry.id} entry={entry} now={now} />
			))}
			{query.isPending ? (
				<>
					<p className="sr-only">{t("loading")}</p>
					{[0, 1, 2].map((slot) => (
						<div key={slot} className="card" aria-hidden="true">
							<div className="skeleton" />
						</div>
					))}
				</>
			) : null}
			{!loaded && query.isError ? (
				<div className="row" role="alert">
					<span className="err">{t("loadFailed")}</span>
					<button
						type="button"
						className="btn btn-secondary"
						onClick={() => void query.refetch()}
					>
						{t("reload")}
					</button>
				</div>
			) : null}
			{loaded && entries.length === 0 ? (
				<p className="muted">{t("empty")}</p>
			) : null}
			{query.isFetchNextPageError ? (
				<div className="row" role="alert">
					<span className="err">{t("moreFailed")}</span>
					<button
						type="button"
						className="btn btn-secondary"
						onClick={() => void query.fetchNextPage()}
					>
						{t("retry")}
					</button>
				</div>
			) : query.hasNextPage ? (
				<button
					type="button"
					className="btn btn-secondary"
					disabled={query.isFetchingNextPage}
					onClick={() => void query.fetchNextPage()}
				>
					{query.isFetchingNextPage ? t("loadingMore") : t("more")}
				</button>
			) : null}
		</section>
	);
}
