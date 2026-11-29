import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

type DB = ReturnType<typeof drizzle<typeof schema>>;

const globalForDb = globalThis as unknown as { __swingDb?: DB | null };

function create(): DB | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  const client = postgres(url, { max: process.env.VERCEL ? 1 : 10 });
  return drizzle(client, { schema });
}

/** Drizzle instance, or null when DATABASE_URL is not configured (in-memory fallback). */
export const db: DB | null = globalForDb.__swingDb !== undefined ? globalForDb.__swingDb : (globalForDb.__swingDb = create());
