// 서버 컴포넌트는 BFF 를 거치지 않고 Eden 으로 api 를 바로 부른다. /api/me 는 부르지 않는다(ADR-055).
import { treaty } from "@elysiajs/eden";
import type { App } from "../../api/app.ts";
import { Panel } from "../components/panel.tsx";

export const dynamic = "force-dynamic";

export default async function Page() {
	const { api } = treaty<App>(process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4101", {
		parseDate: false,
	});
	const limited = await api.limited.get();
	const entry = await api.entries.get();
	return (
		<main>
			<p id="ssr">ssr {limited.status}</p>
			<p id="ssr-date">ssr date {typeof entry.data?.createdAt}</p>
			<Panel />
		</main>
	);
}
