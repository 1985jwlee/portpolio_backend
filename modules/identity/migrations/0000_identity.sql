CREATE SCHEMA IF NOT EXISTS "identity";
--> statement-breakpoint
CREATE TABLE "identity"."user_account" (
	"id" uuid PRIMARY KEY,
	"github_id" bigint NOT NULL,
	"login" text NOT NULL,
	"display_name" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"last_login_at" timestamp with time zone NOT NULL,
	CONSTRAINT "user_account_github_id_unique" UNIQUE ("github_id")
);
--> statement-breakpoint
CREATE TABLE "identity"."session" (
	"id" uuid PRIMARY KEY,
	"token_hash" bytea NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "session_token_hash_unique" UNIQUE ("token_hash"),
	CONSTRAINT "session_user_id_user_account_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."user_account" ("id")
);
--> statement-breakpoint
CREATE INDEX "session_expires_at_idx" ON "identity"."session" ("expires_at");
--> statement-breakpoint
CREATE TABLE "identity"."request_key" (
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
