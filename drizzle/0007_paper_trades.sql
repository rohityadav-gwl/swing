CREATE TABLE "paper_trades" (
	"id" serial PRIMARY KEY NOT NULL,
	"account" text NOT NULL,
	"market" text NOT NULL,
	"strategy" text NOT NULL,
	"symbol" text NOT NULL,
	"company" text DEFAULT '' NOT NULL,
	"side" text DEFAULT 'long' NOT NULL,
	"entry_date" date NOT NULL,
	"entry_price" double precision NOT NULL,
	"qty" double precision NOT NULL,
	"stop_loss" double precision NOT NULL,
	"target" double precision NOT NULL,
	"status" text NOT NULL,
	"exit_date" date,
	"exit_price" double precision,
	"exit_reason" text,
	"pnl" double precision NOT NULL,
	"funding" double precision,
	"legs" jsonb NOT NULL,
	"last_price" double precision NOT NULL,
	"last_date" date NOT NULL,
	"missing_since" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_paper_trades_key" ON "paper_trades" USING btree ("account","symbol","entry_date");--> statement-breakpoint
CREATE INDEX "idx_paper_trades_account" ON "paper_trades" USING btree ("account");--> statement-breakpoint
ALTER TABLE "paper_trades" ENABLE ROW LEVEL SECURITY;