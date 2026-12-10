import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

type DB = ReturnType<typeof drizzle<typeof schema>>;

const globalForDb = globalThis as unknown as { __swingDb?: DB | null };

function create(): DB | null {
  // Production: Supabase in Mumbai (next to the functions in bom1), through its SESSION pooler (port 5432,
  // APP_DATABASE_URL_UNPOOLED). Not the transaction pooler (6543, APP_DATABASE_URL): with one connection per instance
  // postgres.js pipelines parallel queries, and the transaction pooler hangs on that (2026-12-10: every options check
  // timed out; reproduced with three parallel selects).
  const url = process.env.APP_DATABASE_URL_UNPOOLED ?? process.env.APP_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) return null;
  // prepare: false — safe with any pooler (the transaction pooler cannot keep prepared statements).
  // A Vercel instance lives on between the minute-by-minute cron calls. A pooled connection that went quiet can be
  // dropped by the pooler without the client noticing, and every later query then waits forever (2026-12-10: every
  // options check timed out). So close idle connections, renew old ones and give up on slow connects.
  const client = postgres(url, {
    max: process.env.VERCEL ? 1 : 10,
    prepare: false,
    idle_timeout: 20,
    max_lifetime: 5 * 60,
    connect_timeout: 10,
  });
  return drizzle(client, { schema });
}

/** Drizzle instance, or null when neither APP_DATABASE_URL nor DATABASE_URL is configured (in-memory fallback). */
export const db: DB | null = globalForDb.__swingDb !== undefined ? globalForDb.__swingDb : (globalForDb.__swingDb = create());
