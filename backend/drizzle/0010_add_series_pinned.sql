ALTER TABLE "notes" ADD COLUMN "series" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "notes" ADD COLUMN "is_pinned" integer DEFAULT 0 NOT NULL;