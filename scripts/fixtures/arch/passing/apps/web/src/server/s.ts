// 통과 픽스처 B8: server 는 config 를 값으로, api 를 타입으로 임포트한다.
import type { c } from "../../../api/src/compose/c.ts";
import { v } from "../../../../packages/config/src/env.ts";

export const s: [typeof c?, typeof v?] = [];
