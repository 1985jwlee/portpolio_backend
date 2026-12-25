CREATE SCHEMA IF NOT EXISTS "guestbook";
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS "guestbook_read";
--> statement-breakpoint
CREATE TABLE "guestbook"."entry" (
	"id" uuid PRIMARY KEY,
	"author_session_id" uuid,
	"author_user_id" uuid,
	"display_name" text NOT NULL,
	"body" text NOT NULL,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "entry_status_check" CHECK ("status" IN ('visible', 'hidden', 'deleted')),
	CONSTRAINT "entry_body_check" CHECK ("status" = 'deleted' OR char_length("body") BETWEEN 1 AND 1000),
	CONSTRAINT "entry_display_name_check" CHECK (char_length("display_name") <= 40)
);
--> statement-breakpoint
CREATE TABLE "guestbook"."request_key" (
	"actor_key" text NOT NULL,
	"key" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"status" text NOT NULL,
	"response_status" integer,
	"response_body" jsonb,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "request_key_actor_key_key_pk" PRIMARY KEY ("actor_key", "key"),
	CONSTRAINT "request_key_status_check" CHECK ("status" IN ('in_progress', 'done'))
);
--> statement-breakpoint
CREATE TABLE "guestbook"."write_lock" (
	"id" smallint PRIMARY KEY,
	"locked" boolean NOT NULL,
	"reason" text,
	"changed_by" uuid,
	"changed_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "write_lock_single_check" CHECK ("id" = 1),
	CONSTRAINT "write_lock_reason_check" CHECK (char_length("reason") <= 400)
);
--> statement-breakpoint
CREATE TABLE "guestbook"."inbox_message" (
	"consumer" text NOT NULL,
	"message_id" uuid NOT NULL,
	"source" text NOT NULL,
	"type" text NOT NULL,
	"schema_version" integer NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"seq" bigint NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" uuid NOT NULL,
	"aggregate_version" integer NOT NULL,
	"trace_id" uuid NOT NULL,
	"owner_key" text,
	"payload" jsonb NOT NULL,
	"status" text NOT NULL,
	"claim_token" uuid,
	"claimed_by" text,
	"lease_until" timestamp with time zone,
	"attempts" integer NOT NULL DEFAULT 0,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"last_error" text,
	"received_at" timestamp with time zone NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "inbox_message_consumer_message_id_pk" PRIMARY KEY ("consumer", "message_id"),
	CONSTRAINT "inbox_message_status_check" CHECK ("status" IN ('received', 'processing', 'processed', 'dead')),
	CONSTRAINT "inbox_message_last_error_check" CHECK (char_length("last_error") <= 500)
);
--> statement-breakpoint
CREATE INDEX "inbox_message_pending_aggregate_idx" ON "guestbook"."inbox_message" ("consumer", "aggregate_id", "seq") WHERE "status" IN ('received', 'processing');
--> statement-breakpoint
CREATE INDEX "inbox_message_received_next_idx" ON "guestbook"."inbox_message" ("next_attempt_at") WHERE "status" = 'received';
--> statement-breakpoint
CREATE INDEX "inbox_message_processing_lease_idx" ON "guestbook"."inbox_message" ("lease_until") WHERE "status" = 'processing';
--> statement-breakpoint
CREATE INDEX "inbox_message_dead_seq_idx" ON "guestbook"."inbox_message" ("seq") WHERE "status" = 'dead';
--> statement-breakpoint
CREATE TABLE "guestbook_read"."entry_view" (
	"entry_id" uuid PRIMARY KEY,
	"display_name" text NOT NULL,
	"body" text NOT NULL,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"author_kind" text NOT NULL,
	"author_actor_key" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"content_seq" bigint NOT NULL,
	"status_seq" bigint NOT NULL,
	"last_seq" bigint NOT NULL,
	CONSTRAINT "entry_view_status_check" CHECK ("status" IN ('visible', 'hidden', 'deleted')),
	CONSTRAINT "entry_view_author_kind_check" CHECK ("author_kind" IN ('anonymous', 'user'))
);
--> statement-breakpoint
CREATE INDEX "entry_view_visible_entry_id_idx" ON "guestbook_read"."entry_view" ("entry_id" DESC) WHERE "status" = 'visible';
