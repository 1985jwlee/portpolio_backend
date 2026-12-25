// 위반 픽스처 B8-web-config: src/server 밖의 웹이 config 를 임포트한다.
import { config } from "../../../packages/config/src/index.ts";

export const c = config;
