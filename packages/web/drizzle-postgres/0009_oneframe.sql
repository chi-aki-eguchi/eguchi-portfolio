CREATE TABLE "oneframe_frames" (
	"serial" text PRIMARY KEY NOT NULL,
	"roll" text NOT NULL,
	"frame_no" integer NOT NULL,
	"photo_id" integer NOT NULL,
	"secret" boolean DEFAULT false NOT NULL,
	"state" text DEFAULT 'home' NOT NULL,
	"place" text,
	"out_at" text,
	"lit_at" text
);
--> statement-breakpoint
CREATE TABLE "oneframe_rolls" (
	"roll" text PRIMARY KEY NOT NULL,
	"series_id" integer NOT NULL,
	"is_open" boolean DEFAULT false NOT NULL,
	"shop_url" text,
	"price" integer,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "oneframe_frames_roll_no_idx" ON "oneframe_frames" USING btree ("roll","frame_no");