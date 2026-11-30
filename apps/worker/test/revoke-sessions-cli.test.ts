// 세션 폐기 CLI 시험 골격(S2-6) — 이름만 표시한 todo 다. apps/*/test 는 @pf/identity 를 임포트하지 않는다(B13).
import { describe, test } from "bun:test";

describe("revoke-sessions CLI", () => {
	test.todo("S2-6 범위를 주지 않았거나 둘 이상 주면 종료 코드 2 다");
	test.todo("S2-6 --all 은 확인이 없으면 중단한다");
});
