import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const config: NextConfig = {
	output: "standalone",
	// 모노레포라 추적 루트가 저장소 루트여야 standalone 이 워크스페이스 의존까지 담는다.
	outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
	poweredByHeader: false,
};

export default config;
