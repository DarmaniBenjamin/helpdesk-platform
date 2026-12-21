CREATE TABLE "signin_log" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"email" text DEFAULT '' NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"event" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"ip" text DEFAULT '' NOT NULL,
	"country" text DEFAULT '' NOT NULL,
	"region" text DEFAULT '' NOT NULL,
	"city" text DEFAULT '' NOT NULL,
	"user_agent" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "signin_log" ADD CONSTRAINT "signin_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "signin_log_created_idx" ON "signin_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "signin_log_user_idx" ON "signin_log" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "signin_log_event_idx" ON "signin_log" USING btree ("event");