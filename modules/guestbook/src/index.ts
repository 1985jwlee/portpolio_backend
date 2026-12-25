// 공개 표면 — 이 파일이 guestbook 모듈이 내보내는 이름의 유일한 목록이다. `export *` 를 쓰지 않는다.
// 어댑터(adapter/)는 내보내지 않는다 — 조립 루트가 깊은 경로로 직접 임포트한다(B6).

export { Entry } from "./domain/entry.ts";
export { EntryBody } from "./domain/entry-body.ts";
export type { EntryPosted } from "./domain/entry-posted.ts";
export { parseEntryPosted } from "./domain/entry-posted.ts";
export type { EntryRepository } from "./port/entry-repository.ts";
export type {
	EntryViewReader,
	EntryViewRow,
} from "./port/entry-view-reader.ts";
export type {
	EntryViewWriter,
	PostedEntryView,
} from "./port/entry-view-writer.ts";
export type { GuestbookIdempotencyStore } from "./port/idempotency-store.ts";
export type { WriteLock, WriteLockReader } from "./port/write-lock-reader.ts";
export type { WriteLockRepository } from "./port/write-lock-repository.ts";
export type { EntryPage, EntryView } from "./service/entry-view.ts";
export type {
	GuestbookActor,
	PostEntryDeps,
	PostEntryInput,
	PostEntryResult,
} from "./usecase/command/post-entry.ts";
export { PostEntry } from "./usecase/command/post-entry.ts";
export type {
	SetWriteLockDeps,
	SetWriteLockInput,
	SetWriteLockResult,
} from "./usecase/command/set-write-lock.ts";
export { SetWriteLock } from "./usecase/command/set-write-lock.ts";
export { GuestbookProjector } from "./usecase/event/guestbook-projector.ts";
export type { WriteLockState } from "./usecase/query/get-write-lock-state.ts";
export { GetWriteLockState } from "./usecase/query/get-write-lock-state.ts";
export type { ListEntriesInput } from "./usecase/query/list-entries.ts";
export { ListEntries } from "./usecase/query/list-entries.ts";
