import { OPTION_RATES } from "@/engine/options-momentum";
import { oiTrapReport } from "@/lib/oi-trap";

/** OI trap paper trades, today's watch list and the data collected so far, for the Options page. */
export async function GET() {
  const report = await oiTrapReport();
  if (!report) return Response.json({ dbEnabled: false });
  return Response.json({ dbEnabled: true, rates: OPTION_RATES, ...report });
}
