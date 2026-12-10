import { db } from "@/db";
import { istNow } from "@/lib/candles";
import { paperAccounts } from "@/lib/paper";
import { PAPER_START } from "@/lib/paper-trading";

/** The automatic paper accounts of the swing strategies (written by the evening job): summary + every trade. */
export async function GET() {
  const base = { paperStart: PAPER_START, today: istNow().date };
  if (!db) return Response.json({ dbEnabled: false, accounts: [], ...base });
  return Response.json({ dbEnabled: true, accounts: await paperAccounts(), ...base });
}
