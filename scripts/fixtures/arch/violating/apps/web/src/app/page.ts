"use client";
// 위반 픽스처 B8-web-server: app/api 밖의 클라이언트 파일이 server 를 임포트한다.
import { s } from "../server/s.ts";

export const p = s;
