ALTER TABLE "check_in_actions" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "check_in_actions" ADD COLUMN "position" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "check_in_actions" ADD CONSTRAINT "check_in_actions_parent_id_check_in_actions_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."check_in_actions"("id") ON DELETE cascade ON UPDATE no action;