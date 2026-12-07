CREATE TABLE "events"."audit_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "events"."audit_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"at" timestamp with time zone NOT NULL,
	"category" text NOT NULL,
	"action" text NOT NULL,
	"actor_role" text NOT NULL,
	"actor_key" text,
	"target_type" text,
	"target_id" text,
	"outcome" text NOT NULL,
	"reason_code" text,
	"trace_id" uuid NOT NULL,
	"detail" jsonb NOT NULL
);
