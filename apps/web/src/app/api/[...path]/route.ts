import { forwardToApi } from "../../../server/forward.ts";

// Next 는 두 번째 인자로 `params` 를 넘긴다 — 요청만 넘기도록 감싼다.
const handle = (request: Request) => forwardToApi(request);

export {
	handle as DELETE,
	handle as GET,
	handle as HEAD,
	handle as OPTIONS,
	handle as PATCH,
	handle as POST,
	handle as PUT,
};
