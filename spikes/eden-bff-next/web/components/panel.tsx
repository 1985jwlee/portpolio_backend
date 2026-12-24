"use client";

import { useState } from "react";
import { useMe } from "../hooks/use-me.ts";

export function Panel() {
	const { me, rename, logout, limited } = useMe();
	const [log, setLog] = useState("");
	return (
		<section>
			<p id="me">{me === null ? "loading" : `${me.kind}:${me.displayName}`}</p>
			<p id="date">{me === null ? "" : typeof me.checkedAt}</p>
			<button type="button" id="rename" onClick={async () => setLog(`rename ${await rename("재우")}`)}>rename</button>
			<button type="button" id="logout" onClick={async () => setLog(`logout ${await logout()}`)}>logout</button>
			<button type="button" id="limited" onClick={async () => setLog(`limited ${await limited()}`)}>limited</button>
			<p id="log">{log}</p>
		</section>
	);
}
