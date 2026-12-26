CREATE TABLE "events"."outbox_event" (
	"id" uuid PRIMARY KEY,
	"seq" bigint GENERATED ALWAYS AS IDENTITY,
	"type" text NOT NULL,
	"schema_version" integer NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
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
	"created_at" timestamp with time zone NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "outbox_event_seq_unique" UNIQUE ("seq"),
	CONSTRAINT "outbox_event_status_check" CHECK ("status" IN ('new', 'processing', 'published', 'dead')),
	CONSTRAINT "outbox_event_last_error_check" CHECK (char_length("last_error") <= 500)
);
--> statement-breakpoint
CREATE INDEX "outbox_event_new_seq_idx" ON "events"."outbox_event" ("seq") WHERE "status" = 'new';
--> statement-breakpoint
CREATE INDEX "outbox_event_processing_lease_idx" ON "events"."outbox_event" ("lease_until") WHERE "status" = 'processing';
--> statement-breakpoint
CREATE INDEX "outbox_event_dead_seq_idx" ON "events"."outbox_event" ("seq") WHERE "status" = 'dead';
--> statement-breakpoint
CREATE INDEX "outbox_event_aggregate_seq_idx" ON "events"."outbox_event" ("aggregate_id", "seq");
--> statement-breakpoint
CREATE TABLE "events"."trace_step" (
	"id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	"trace_id" uuid NOT NULL,
	"step" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"detail" jsonb NOT NULL,
	"owner_key" text,
	CONSTRAINT "trace_step_step_check" CHECK ("step" IN ('written', 'outboxed', 'dispatched', 'received', 'processed', 'retried', 'failed', 'dead')),
	CONSTRAINT "trace_step_detail_check" CHECK (pg_column_size("detail") <= 512)
);
--> statement-breakpoint
CREATE INDEX "trace_step_trace_id_idx" ON "events"."trace_step" ("trace_id", "id");
