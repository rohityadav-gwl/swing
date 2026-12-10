import { z } from "zod";
import { addDays, istNow } from "@/lib/candles";
import { resolveRun, runUniverse } from "@/lib/runner";
import { sma } from "@/engine/indicators";
import { PAPER_START } from "@/lib/paper-trading";
import { recentSignals, REPLAY_DAYS } from "@/lib/scan";
import { resolveUniverse, runSchema } from "@/lib/universe";

const bodySchema = runSchema.extend({
  /** Look for signals in the last N completed candles (1 = latest candle only) */
  lastBars: z.coerce.number().int().min(1).max(30).default(1),
  /** Pre-close mode: include today's unfinished candle (fresh prices), e.g. for buying at 3:15–3:25 PM */
  live: z.boolean().default(false),
  /**
   * Count capital, open positions and "already in a trade" like the paper accounts: replay only from their go-live
   * (PAPER_START), not a year of trades you never took. Off: the one-year replay.
   */
  paperCapital: z.boolean().default(false),
});

export const maxDuration = 300;

const SKIP_TEXT = {
  "in-position": "a trade from an earlier signal is still open",
  cooldown: "in cooldown after a recent stop loss",
  "max-positions": "the max open positions limit is reached",
  "no-capital": "buying it would exceed your total capital",
} as const;

export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  const { index, sectors, lastBars, live, paperCapital } = parsed.data;

  let run, universe;
  try {
    run = resolveRun(parsed.data);
    universe = await resolveUniverse(index, sectors);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }

  const today = istNow().date;
  const replayFrom = paperCapital ? PAPER_START : addDays(today, -REPLAY_DAYS);
  let res;
  try {
    res = await runUniverse(run, universe, replayFrom, today, { live });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
  const { cutoff, results } = recentSignals(res, universe, lastBars, today);

  const filtered = [
    ...res.blocked.filter((b) => b.date >= cutoff).map((b) => ({ symbol: b.symbol, industry: b.industry, date: b.date, reason: b.reason, detail: b.detail })),
    ...res.skipped.filter((s) => s.date >= cutoff).map((s) => ({ symbol: s.symbol, industry: s.industry, date: s.date, reason: s.reason, detail: SKIP_TEXT[s.reason] })),
  ].sort((a, b) => b.date.localeCompare(a.date) || a.symbol.localeCompare(b.symbol));

  const openPositions = res.trades.filter((t) => t.reason === "open").length;

  // Breadth: share of the universe closing above its 50 / 200 SMA, and the latest day's advancers.
  let above50 = 0, above200 = 0, advancers = 0, counted = 0;
  for (const { candles } of res.last.values()) {
    const closes = candles.map((c) => c.close);
    const last = closes.at(-1)!;
    const s50 = sma(closes, 50).at(-1);
    const s200 = sma(closes, 200).at(-1);
    counted++;
    if (s50 != null && last > s50) above50++;
    if (s200 != null && last > s200) above200++;
    if (closes.length > 1 && last > closes[closes.length - 2]) advancers++;
  }
  const pct = (n: number) => (counted ? (n / counted) * 100 : 0);
  return Response.json({
    scanned: universe.length,
    market: res.market.latest ?? null,
    marketName: res.market.name ?? "NIFTY 50",
    marketSma: run.exec.marketSma,
    openPositions,
    /** First day whose signals were taken in the replay (paper go-live, or a year ago) */
    replayFrom,
    paperCapital,
    breadth: { above50: pct(above50), above200: pct(above200), advancers: pct(advancers), counted },
    results,
    filtered,
    errors: res.errors,
    live,
    /** Live scan: today's candle is unfinished for this many stocks (market still open) */
    provisionalStocks: res.provisional,
    /** Live scan: oldest Yahoo price time across the universe, IST "YYYY-MM-DD HH:MM" */
    pricesAsOf: res.pricesAsOf ? new Date(res.pricesAsOf + 5.5 * 3600e3).toISOString().slice(0, 16).replace("T", " ") : null,
  });
}
