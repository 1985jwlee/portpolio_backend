// 공개 표면 — 이 파일이 events 모듈이 내보내는 이름의 유일한 목록이다. `export *` 를 쓰지 않는다.
// adapter 는 여기서 다시 내보내지 않는다(B6) — 조립 루트가 직접 받는다(Q2, 01-repository-structure §5).

export { DetailValidator } from "./audit/detail-validator.ts";
export type { EventsLog } from "./port/events-log.ts";
export type { InboxStore } from "./port/inbox-store.ts";
export type { OutboxStore } from "./port/outbox-store.ts";
export type { TraceEntry, TraceRecorder } from "./port/trace-recorder.ts";
export type { RetrySettings } from "./service/retry-policy.ts";
export { RetryPolicy } from "./service/retry-policy.ts";
export type { BatchSettings } from "./usecase/event/delivery-batch.ts";
export type { DispatchOutboxDeps } from "./usecase/event/dispatch-outbox.ts";
export { DispatchOutbox } from "./usecase/event/dispatch-outbox.ts";
export type { ReapLeasesDeps } from "./usecase/event/reap-leases.ts";
export { ReapLeases } from "./usecase/event/reap-leases.ts";
export type { ReceiveMessageDeps } from "./usecase/event/receive-message.ts";
export { ReceiveMessage } from "./usecase/event/receive-message.ts";
export type { RunInboxDeps } from "./usecase/event/run-inbox.ts";
export { RunInbox } from "./usecase/event/run-inbox.ts";
