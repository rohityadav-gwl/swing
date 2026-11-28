import { CRYPTO_PRESETS, CRYPTO_STRATEGY } from "@/components/presets";
import { candidatesFor, runPortfolio } from "@/engine/execution";
import { addDays, completedOnly, getCandles, istNow } from "@/lib/candles";
import { isCryptoSymbol } from "@/lib/crypto";
import { evaluateSymbol, loadMarket, marketFor, resolveRun, warmupCalendarDays } from "@/lib/runner";

/**
 * GET /api/candles/RELIANCE?days=365&strategy=sma-bounce&p.smaPeriod=50&e.marketSma=50
 * → candles, strategy overlays, the trades you would actually have taken (one position at a time, with exits),
 *   repeat signals ignored while already in a trade, and setups blocked by a filter.
 * Crypto symbols default to the crypto strategy and "Your crypto rules" when no settings are passed.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/candles/[symbol]">) {
  const { symbol } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const requested = Number(sp.get("days") ?? 365);
  const days = Number.isFinite(requested) ? Math.min(Math.max(Math.round(requested), 1), 3650) : 365;
  const pick = (prefix: string) =>
    Object.fromEntries([...sp].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), Number(v)]));

  try {
    const sym = decodeURIComponent(symbol).toUpperCase();
    const crypto = isCryptoSymbol(sym);
    const run = resolveRun({
      strategy: sp.get("strategy") ?? (crypto ? CRYPTO_STRATEGY.id : "sma-bounce"),
      params: pick("p."),
      exec: { ...(crypto ? CRYPTO_PRESETS[0].exec : {}), ...pick("e.") },
    });
    const today = istNow().date;
    const viewFrom = addDays(today, -days);
    const dataFrom = addDays(viewFrom, -warmupCalendarDays(run));
    const candles = completedOnly(await getCandles(sym, dataFrom), sym);
    const market = await loadMarket(run.exec, dataFrom, false, marketFor([sym]));
    const ev = evaluateSymbol(run, candles, market);

    // Resolve every signal as a trade, then keep one position at a time (as the backtest does).
    const cands = candidatesFor(sym, candles, ev.signals, run.exec, viewFrom, today);
    const pf = runPortfolio(cands, { ...run.exec, maxCapital: 0, maxOpenPositions: 0 });
    const dir = run.exec.direction ?? 1;
    const wrongSide = ev.wrongSide.filter((d) => d >= viewFrom).length;

    return Response.json({
      strategy: { id: run.strategy.id, name: run.strategy.name },
      market: market.name,
      direction: dir,
      candles: candles.filter((c) => c.date >= viewFrom),
      // Long-only: the "low" line only matters for shorts, so leave it out.
      overlays: ev.overlays.filter((o) => !(dir === 1 && o.id === "ll")).map((o) => ({ ...o, points: o.points.filter((pt) => pt.time >= viewFrom) })),
      trades: pf.trades,
      /** Signal days ignored because a trade in this symbol was already open */
      repeats: pf.skipped.filter((s) => s.reason === "in-position" || s.reason === "cooldown").map((s) => ({ date: s.date, reason: s.reason })),
      /** Signals on the side you don't trade (e.g. shorts with "long only") */
      wrongSide,
      blocked: ev.blocked.filter((b) => b.date >= viewFrom),
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
