import { z } from "zod";
import { addDays, istNow } from "@/lib/candles";
import { resolveRun, runUniverse } from "@/lib/runner";
import { sma } from "@/engine/indicators";
import { resolveUniverse, runSchema } from "@/lib/universe";

const bodySchema = runSchema.extend({
  /** Look for signals in the last N completed candles (1 = latest candle only) */
  lastBars: z.coerce.number().int().min(1).max(30).default(1),
  /** Pre-close mode: include today's unfinished candle (fresh prices), e.g. for buying at 3:15–3:25 PM */
  live: z.boolean().default(false),
});

export const maxDuration = 300;

/** History replayed so "already in a trade", cooldown and position-cap state are realistic. */
const REPLAY_DAYS = 365;

const SKIP_TEXT = {
  "in-position": "a trade from an earlier signal is still open",
  cooldown: "in cooldown after a recent stop loss",
  "max-positions": "the max open positions limit is reached",
  "no-capital": "buying it would exceed your total capital",
} as const;

export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  const { index, sectors, lastBars, live } = parsed.data;

  let run, universe;
  try {
    run = resolveRun(parsed.data);
    universe = await resolveUniverse(index, sectors);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }

  const today = istNow().date;
  let res;
  try {
    res = await runUniverse(run, universe, addDays(today, -REPLAY_DAYS), today, { live });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
  // In a live scan before 15:30, today's candle is unfinished: its signals are provisional.
  const provisionalDate = res.provisional > 0 ? today : null;

  // Cutoff = date of the Nth-last candle on the trading calendar. Use the stock with the most recent (then longest)
  // history: a suspended or newly listed stock would otherwise shift the cutoff.
  let calendar: { date: string }[] = [];
  for (const { candles } of res.last.values()) {
    const a = candles.at(-1)?.date ?? "", b = calendar.at(-1)?.date ?? "";
    if (a > b || (a === b && candles.length > calendar.length)) calendar = candles;
  }
  const cutoff = calendar[Math.max(0, calendar.length - lastBars)]?.date ?? today;
  const company = new Map(universe.map((u) => [u.symbol, u.company]));

  const results = res.trades
    .filter((t) => t.entryDate >= cutoff)
    .map((t) => {
      const candles = res.last.get(t.symbol)!.candles;
      const lastC = candles[candles.length - 1];
      return {
        symbol: t.symbol, company: company.get(t.symbol) ?? t.symbol, industry: t.industry,
        date: t.entryDate, entry: t.entry, stopLoss: t.stopLoss, target: t.target, qty: t.qty,
        side: t.side ?? "long",
        riskPct: (Math.abs(t.entry - t.stopLoss) / t.entry) * 100,
        lastClose: lastC.close, lastDate: lastC.date,
        barsAgo: candles.length - 1 - candles.findIndex((c) => c.date === t.entryDate),
        provisional: t.entryDate === provisionalDate,
        status: t.reason === "open" ? "open" : t.reason.includes("target") ? "target hit" : t.reason === "trail" ? "target hit, rest trailed" : t.reason === "time" ? "time exit" : "stopped",
      };
    })
    .sort((a, b) => a.barsAgo - b.barsAgo || a.riskPct - b.riskPct);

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
