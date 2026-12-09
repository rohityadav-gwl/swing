import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

type DB = ReturnType<typeof drizzle<typeof schema>>;

const globalForDb = globalThis as unknown as { __swingDb?: DB | null };

function create(): DB | null {
  // APP_DATABASE_URL (production: Supabase, Mumbai, next to the functions in bom1) wins over the Neon integration's DATABASE_URL.
  const url = process.env.APP_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) return null;
  // prepare: false — Supabase's transaction pooler (port 6543) cannot keep prepared statements between queries.
  const client = postgres(url, { max: process.env.VERCEL ? 1 : 10, prepare: false });
  return drizzle(client, { schema });
}

/** Drizzle instance, or null when neither APP_DATABASE_URL nor DATABASE_URL is configured (in-memory fallback). */
export const db: DB | null = globalForDb.__swingDb !== undefined ? globalForDb.__swingDb : (globalForDb.__swingDb = create());
