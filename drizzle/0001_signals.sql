CREATE TABLE "signals" (
	"id" serial PRIMARY KEY NOT NULL,
	"market" text NOT NULL,
	"strategy" text NOT NULL,
	"symbol" text NOT NULL,
	"company" text DEFAULT '' NOT NULL,
	"signal_date" date NOT NULL,
	"side" text DEFAULT 'long' NOT NULL,
	"entry" double precision NOT NULL,
	"stop_loss" double precision NOT NULL,
	"target" double precision NOT NULL,
	"qty" double precision NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_signals_key" ON "signals" USING btree ("strategy","symbol","signal_date");--> statement-breakpoint
CREATE INDEX "idx_signals_date" ON "signals" USING btree ("signal_date");