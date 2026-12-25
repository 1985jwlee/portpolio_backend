import { useCallback, useEffect, useState } from "react";
import { browserApi } from "../lib/api.ts";
import { loadMe, type MeState, signOut } from "../lib/me.ts";

export function useMe(): {
	readonly state: MeState;
	readonly refresh: () => Promise<void>;
	readonly logout: () => Promise<boolean>;
} {
	const [state, setState] = useState<MeState>({ status: "loading" });

	const refresh = useCallback(async () => {
		setState(await loadMe(browserApi()));
	}, []);

	const logout = useCallback(() => signOut(browserApi()), []);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	return { state, refresh, logout };
}
