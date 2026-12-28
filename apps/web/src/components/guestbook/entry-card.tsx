import { useLocale, useTranslations } from "next-intl";
import { type Entry, relativeTime } from "../../lib/guestbook.ts";
import { UserName } from "../user-name.tsx";

export function EntryCard({ entry, now }: { entry: Entry; now: number }) {
	const t = useTranslations("guestbook");
	const locale = useLocale();
	return (
		<article className="card entry">
			<header className="entry-meta">
				<UserName
					name={entry.displayName}
					guest={entry.authorKind === "anonymous"}
				/>
				<span className="badge">{t(entry.authorKind)}</span>
				{entry.isMine ? <span className="badge">{t("mine")}</span> : null}
				<time className="help" dateTime={entry.createdAt}>
					{relativeTime(locale, entry.createdAt, now) ?? t("justNow")}
					{/* 삭제 요청에 적을 시각. 문자열을 그대로 잘라 서버와 브라우저가 같은 글자를 낸다. */}
					{` · ${entry.createdAt.slice(0, 10)} ${entry.createdAt.slice(11, 16)} UTC`}
				</time>
			</header>
			{/* 글자로만 그린다. */}
			<p className="entry-body" dir="auto">
				{entry.body}
			</p>
		</article>
	);
}

/** 보냈지만 답을 아직 받지 못한 글. */
export function PendingCard({
	name,
	body,
	status,
}: {
	name: string | undefined;
	body: string;
	status: string;
}) {
	return (
		<article className="card entry entry-pending">
			<header className="entry-meta">
				{name === undefined ? null : <UserName name={name} />}
				<span className="badge">{status}</span>
			</header>
			<p className="entry-body" dir="auto">
				{body}
			</p>
		</article>
	);
}
