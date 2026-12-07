CREATE TABLE "option_paper" (
	"id" serial PRIMARY KEY NOT NULL,
	"trade_date" date NOT NULL,
	"side" text NOT NULL,
	"expiry" date NOT NULL,
	"strike" double precision,
	"base" double precision,
	"base_time" text,
	"trigger" double precision,
	"limit_price" double precision,
	"status" text NOT NULL,
	"fill" double precision,
	"fill_time" text,
	"stop_loss" double precision,
	"qty" double precision NOT NULL,
	"exit_date" date,
	"exit_time" text,
	"exit_price" double precision,
	"exit_reason" text,
	"pnl" double precision,
	"last_price" double precision,
	"last_check" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_option_paper_day_side" ON "option_paper" USING btree ("trade_date","side");--> statement-breakpoint
CREATE INDEX "idx_option_paper_status" ON "option_paper" USING btree ("status");