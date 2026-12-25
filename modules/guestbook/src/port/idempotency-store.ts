// 멱등 저장소 포트의 guestbook 닻 — kernel 포트를 이 모듈의 트랜잭션 타입으로 좁힌다.
// check-cqrs 가 어댑터를 모듈 안 포트 파일에 묶어 port-kinds.json 과 대조하므로 이 파일이 필요하다.
import type { TxContext } from "@pf/db";
import type { IdempotencyStore } from "@pf/kernel";

export type GuestbookIdempotencyStore = IdempotencyStore<TxContext>;
