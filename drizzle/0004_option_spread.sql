CREATE TABLE "option_spread" (
	"id" serial PRIMARY KEY NOT NULL,
	"trade_date" date NOT NULL,
	"direction" text,
	"side" text,
	"expiry" date,
	"prev_close" double precision,
	"spot" double precision,
	"sell_strike" double precision,
	"buy_strike" double precision,
	"status" text NOT NULL,
	"note" text,
	"qty" double precision NOT NULL,
	"sell_entry" double precision,
	"buy_entry" double precision,
	"exit_date" date,
	"exit_time" text,
	"sell_exit" double precision,
	"buy_exit" double precision,
	"pnl" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_option_spread_day" ON "option_spread" USING btree ("trade_date");--> statement-breakpoint
CREATE INDEX "idx_option_spread_status" ON "option_spread" USING btree ("status");