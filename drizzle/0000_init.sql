CREATE TABLE "backtest_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"label" text NOT NULL,
	"strategy" text DEFAULT 'sma-bounce' NOT NULL,
	"params" jsonb NOT NULL,
	"summary" jsonb NOT NULL,
	"trades" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "candles" (
	"symbol" text NOT NULL,
	"date" date NOT NULL,
	"open" double precision NOT NULL,
	"high" double precision NOT NULL,
	"low" double precision NOT NULL,
	"close" double precision NOT NULL,
	"volume" double precision NOT NULL,
	CONSTRAINT "candles_symbol_date_pk" PRIMARY KEY("symbol","date")
);
--> statement-breakpoint
CREATE TABLE "index_constituents" (
	"index_code" text NOT NULL,
	"symbol" text NOT NULL,
	"company" text NOT NULL,
	"industry" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "index_constituents_index_code_symbol_pk" PRIMARY KEY("index_code","symbol")
);
--> statement-breakpoint
CREATE TABLE "positions" (
	"id" serial PRIMARY KEY NOT NULL,
	"symbol" text NOT NULL,
	"company" text DEFAULT '' NOT NULL,
	"industry" text DEFAULT '' NOT NULL,
	"strategy" text DEFAULT 'manual' NOT NULL,
	"signal_date" date,
	"entry_date" date NOT NULL,
	"entry_price" double precision NOT NULL,
	"qty" double precision NOT NULL,
	"stop_loss" double precision NOT NULL,
	"initial_stop_loss" double precision,
	"target" double precision NOT NULL,
	"levels_changed_on" date,
	"status" text DEFAULT 'open' NOT NULL,
	"exit_date" date,
	"exit_price" double precision,
	"exit_reason" text,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "symbol_sync" (
	"symbol" text PRIMARY KEY NOT NULL,
	"first_date" date NOT NULL,
	"last_date" date NOT NULL,
	"synced_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_constituents_code" ON "index_constituents" USING btree ("index_code");--> statement-breakpoint
CREATE INDEX "idx_positions_status" ON "positions" USING btree ("status");