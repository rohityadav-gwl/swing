import { desc } from "drizzle-orm";
import { db } from "@/db";
import { optionPaper } from "@/db/schema";
import { OPTION_RATES, OPTION_RULES } from "@/engine/options-momentum";
import { istNow } from "@/lib/candles";

/** NIFTY options paper trades for the Options page (the report is computed in the page, so filters need no reload). */
export async function GET() {
  const base = { rules: OPTION_RULES, rates: OPTION_RATES, today: istNow().date };
  if (!db) return Response.json({ dbEnabled: false, rows: [], ...base });
  const rows = await db.select().from(optionPaper).orderBy(desc(optionPaper.tradeDate), optionPaper.side);
  return Response.json({ dbEnabled: true, rows, ...base });
}
