import { addDays, completedOnly, getCandles, istNow } from "@/lib/candles";
import { evaluateSymbol, loadMarket, resolveRun, warmupCalendarDays } from "@/lib/runner";

/**
 * GET /api/candles/RELIANCE?days=365&strategy=sma-bounce&p.smaPeriod=50&e.marketSma=50
 * → candles, strategy overlays, signals and filtered setups for charting.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/candles/[symbol]">) {
  const { symbol } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const requested = Number(sp.get("days") ?? 365);
  const days = Number.isFinite(requested) ? Math.min(Math.max(Math.round(requested), 1), 3650) : 365;
  const pick = (prefix: string) =>
    Object.fromEntries([...sp].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), Number(v)]));

  try {
    const run = resolveRun({ strategy: sp.get("strategy") ?? "sma-bounce", params: pick("p."), exec: pick("e.") });
    const today = istNow().date;
    const viewFrom = addDays(today, -days);
    const dataFrom = addDays(viewFrom, -warmupCalendarDays(run));
    const candles = completedOnly(await getCandles(decodeURIComponent(symbol).toUpperCase(), dataFrom));
    const market = await loadMarket(run.exec, dataFrom);
    const ev = evaluateSymbol(run, candles, market);
    return Response.json({
      strategy: { id: run.strategy.id, name: run.strategy.name },
      candles: candles.filter((c) => c.date >= viewFrom),
      overlays: ev.overlays.map((o) => ({ ...o, points: o.points.filter((pt) => pt.time >= viewFrom) })),
      signals: ev.signals.filter((s) => s && s.date >= viewFrom),
      blocked: ev.blocked.filter((b) => b.date >= viewFrom),
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
