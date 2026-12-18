DROP INDEX "uq_oi_trap_series";--> statement-breakpoint
CREATE UNIQUE INDEX "uq_oi_trap_open" ON "oi_trap" USING btree ("symbol","side") WHERE "oi_trap"."status" = 'open';