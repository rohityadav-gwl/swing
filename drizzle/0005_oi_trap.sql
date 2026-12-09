CREATE TABLE "oi_snapshot" (
	"id" serial PRIMARY KEY NOT NULL,
	"date" date NOT NULL,
	"slot" text NOT NULL,
	"symbol" text NOT NULL,
	"expiry" date NOT NULL,
	"nse_time" text NOT NULL,
	"spot" double precision NOT NULL,
	"strikes" "bytea" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "oi_trap" (
	"id" serial PRIMARY KEY NOT NULL,
	"symbol" text NOT NULL,
	"direction" text NOT NULL,
	"side" text NOT NULL,
	"expiry" date NOT NULL,
	"prev_close" double precision NOT NULL,
	"level" double precision NOT NULL,
	"level_oi_prev" double precision NOT NULL,
	"level_oi_now" double precision NOT NULL,
	"signal_date" date NOT NULL,
	"signal_slot" text NOT NULL,
	"spot" double precision NOT NULL,
	"strike" double precision NOT NULL,
	"qty" double precision NOT NULL,
	"entry" double precision NOT NULL,
	"entry_ltp" double precision,
	"status" text NOT NULL,
	"peak" double precision,
	"peak_date" date,
	"last_price" double precision,
	"last_check" timestamp with time zone,
	"exit_date" date,
	"exit_time" text,
	"exit_price" double precision,
	"exit_reason" text,
	"pnl" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_oi_snapshot" ON "oi_snapshot" USING btree ("date","slot","symbol");--> statement-breakpoint
CREATE INDEX "idx_oi_snapshot_symbol" ON "oi_snapshot" USING btree ("symbol","date");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_oi_trap_series" ON "oi_trap" USING btree ("symbol","side","expiry");--> statement-breakpoint
CREATE INDEX "idx_oi_trap_status" ON "oi_trap" USING btree ("status");