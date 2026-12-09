import { desc } from "drizzle-orm";
import { db } from "@/db";
import { optionSpread } from "@/db/schema";
import { OPTION_RATES } from "@/engine/options-momentum";
import { SPREAD_RULES } from "@/engine/options-spread";
import { istNow } from "@/lib/candles";

/** Overnight hedged option selling, paper trades for the Options page. */
export async function GET() {
  const base = { rules: SPREAD_RULES, rates: OPTION_RATES, today: istNow().date };
  if (!db) return Response.json({ dbEnabled: false, rows: [], ...base });
  const rows = await db.select().from(optionSpread).orderBy(desc(optionSpread.tradeDate));
  return Response.json({ dbEnabled: true, rows, ...base });
}
