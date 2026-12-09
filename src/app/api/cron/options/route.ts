import { pickExpiry, pickReference } from "@/engine/options-momentum";
import { istNow } from "@/lib/candles";
import { cronAuthError } from "@/lib/cron-auth";
import { NseClient } from "@/lib/nse-options";
import { beat } from "@/lib/heartbeat";
import { optionsTick, resetTodayPicks, warnIfSchedulerStopped } from "@/lib/options-paper";
import { spreadTick } from "@/lib/options-spread";

/**
 * NIFTY options paper trading, one check: GET /api/cron/options
 * Call every minute 9:15–15:30 IST on weekdays (cron-job.org) with "Authorization: Bearer <CRON_SECRET>".
 * Outside market hours, on weekends and on NSE holidays it does nothing.
 * ?check=1 only reads NSE (any time) and shows what 9:20 would pick from the latest prices: no trades, no messages.
 * ?by=<caller> names the scheduler (default cronjob = cron-job.org; github = the GitHub Actions backup, which also
 * warns on Telegram when cron-job.org has gone quiet). ?repick=1 redoes today's pick at NSE's 9:20:00 prices.
 * The same checks run the overnight hedged option selling (lib/options-spread): open at 3:25 PM, close at 9:20 AM.
 */
export const maxDuration = 60;

export async function GET(req: Request) {
  const denied = cronAuthError(req);
  if (denied) return denied;
  if (new URL(req.url).searchParams.get("check") === "1") {
    try {
      const nse = new NseClient();
      const expiries = await nse.expiries();
      const expiry = pickExpiry(expiries, istNow().date);
      if (!expiry) return Response.json({ ok: false, error: "no expiry after today" }, { status: 500 });
      const snap = await nse.chain(expiry);
      return Response.json({
        ok: true, nseTime: `${snap.date} ${snap.time}`, spot: snap.spot, expiry,
        strikesTraded: { CE: snap.quotes.CE.length, PE: snap.quotes.PE.length },
        wouldPick: { CE: pickReference(snap.quotes.CE), PE: pickReference(snap.quotes.PE) },
      });
    } catch (e) {
      return Response.json({ ok: false, error: (e as Error).message }, { status: 502 });
    }
  }
  const params = new URL(req.url).searchParams;
  const caller = params.get("by") ?? "cronjob";
  try {
    await beat(caller).catch((e) => console.error("heartbeat failed", e));
    if (caller !== "cronjob") await warnIfSchedulerStopped().catch((e) => console.error("scheduler warning failed", e));
    const repicked = params.get("repick") === "1" ? await resetTodayPicks() : null;
    // The two paper strategies run independently: one failing does not stop the other.
    const [momentum, spread] = await Promise.all([
      optionsTick().catch((e) => ({ ok: false, actions: [] as string[], error: (e as Error).message })),
      spreadTick().catch((e) => ({ ok: false, actions: [] as string[], error: (e as Error).message })),
    ]);
    if (momentum.error) console.error("options tick failed", momentum.error);
    if (spread.error) console.error("spread tick failed", spread.error);
    const result = { ...momentum, spread, ...(repicked != null && { repicked }) };
    return Response.json(result, { status: momentum.error || spread.error ? 500 : 200 });
  } catch (e) {
    console.error("options tick failed", e);
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
