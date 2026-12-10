import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { appState } from "@/db/schema";
import { DEFAULT_COSTS, parseCosts, type CostSettings } from "@/engine/option-costs";

/**
 * The cost settings chosen on the Options page (brokerage, slippage), kept in app_state so the Telegram alerts
 * and the evening summary use the same numbers as the page. Defaults when nothing is saved or there is no database.
 */
const KEY = "options:costs";

export async function getCosts(): Promise<CostSettings> {
  if (!db) return DEFAULT_COSTS;
  try {
    const [row] = await db.select().from(appState).where(eq(appState.key, KEY));
    return parseCosts(row?.value);
  } catch {
    return DEFAULT_COSTS;
  }
}

export async function saveCosts(input: unknown): Promise<CostSettings> {
  const value = parseCosts(input);
  if (!db) return value;
  await db.insert(appState).values({ key: KEY, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appState.key, set: { value, updatedAt: new Date() } });
  return value;
}
