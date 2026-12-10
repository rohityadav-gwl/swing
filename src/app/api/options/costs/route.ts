import { BROKERAGE_CHOICES, DEFAULT_COSTS, SLIPPAGE_CHOICES } from "@/engine/option-costs";
import { getCosts, saveCosts } from "@/lib/option-costs";

const choices = { brokerage: BROKERAGE_CHOICES, slippage: SLIPPAGE_CHOICES, defaults: DEFAULT_COSTS };

/** GET: the cost settings of the options paper trades (brokerage, slippage), saved from the Options page. */
export async function GET() {
  return Response.json({ costs: await getCosts(), ...choices });
}

/**
 * POST { brokeragePerOrder, momentumSlippage, momentumSlippageUnit, spreadSlippage, spreadSlippageUnit }: saves them for the page, the Telegram alerts
 * and the evening summary. A value outside the choices falls back to its default.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  try {
    return Response.json({ costs: await saveCosts(body), ...choices });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
