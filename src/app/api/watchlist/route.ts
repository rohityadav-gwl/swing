import { z } from "zod";
import { defaultsOf } from "@/engine/params";
import { addDays, completedOnly, getCandles, istNow, mapLimit } from "@/lib/candles";
import { loadMarket, marketFor } from "@/lib/runner";
import { resolveUniverse, universeSchema } from "@/lib/universe";
import { EXEC_PARAMS, type ExecParams } from "@/engine/execution";
import { strategiesFor } from "@/strategies";
import { isCryptoSymbol } from "@/lib/crypto";
import { WATCH_HORIZON } from "@/strategies/helpers";

const bodySchema = universeSchema.extend({
  /** Max stocks per strategy */
  limit: z.coerce.number().int().min(1).max(100).default(15),
  /** Only this strategy (each stock strategy has its own stock list); empty = all */
  strategy: z.string().optional(),
});

export const maxDuration = 300;

/**
 * POST /api/watchlist → for every strategy with watch support: stocks that have NOT triggered yet,
 * ranked by distance to the trigger, with a calibrated chance of a signal within 7 trading days.
 * Uses each strategy's default settings (the same as the scanner defaults).
 */
export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  const { index, sectors, limit, strategy } = parsed.data;

  let universe;
  try {
    universe = await resolveUniverse(index, sectors);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }

  const crypto = universe.length > 0 && universe.every((u) => isCryptoSymbol(u.symbol));
  const strategies = strategiesFor(crypto).filter((s) => s.watch && (!strategy || s.id === strategy));
  if (!strategies.length) return Response.json({ error: `No watchlist for strategy "${strategy}"` }, { status: 400 });
  const from = addDays(istNow().date, -Math.ceil(Math.max(...strategies.map((s) => s.warmupBars(defaultsOf(s.params)))) * 1.6 + 30));
  const errors: { symbol: string; error: string }[] = [];
  const lists = new Map(strategies.map((s) => [s.id, [] as unknown[]]));
  const exec = defaultsOf(EXEC_PARAMS) as unknown as ExecParams;
  const mk = marketFor(universe.map((u) => u.symbol));
  const market = await loadMarket(exec, addDays(istNow().date, -400), false, mk).catch(() => null);
  // Crypto trades both ways: watch both breakouts and breakdowns. The BTC trend decides which side is tradable now
  // (longs while BTC is above its SMA, shorts while below); the other side is listed but marked as paused.
  const side: "long" | "short" = crypto && market?.latest && !market.latest.ok ? "short" : "long";
  const sides: ("long" | "short")[] = crypto ? ["long", "short"] : ["long"];

  await mapLimit(universe, 8, async (u) => {
    try {
      const candles = completedOnly(await getCandles(u.symbol, from), u.symbol);
      if (candles.length < 2) return;
      const last = candles[candles.length - 1];
      for (const s of strategies) {
        for (const sd of sides) {
          const w = s.watch!(candles, defaultsOf(s.params), sd);
          if (w) lists.get(s.id)!.push({ symbol: u.symbol, company: u.company, industry: u.industry, close: last.close, date: last.date, ...w, allowed: !crypto || !market?.latest || sd === side });
        }
      }
    } catch (e) {
      errors.push({ symbol: u.symbol, error: (e as Error).message });
    }
  });


  return Response.json({
    horizonDays: WATCH_HORIZON,
    scanned: universe.length,
    market: market?.latest ?? null,
    marketSma: exec.marketSma,
    marketName: mk.name,
    side,
    currency: crypto ? "USD" : "INR",
    strategies: strategies.map((s) => ({
      id: s.id,
      name: s.name,
      items: (lists.get(s.id) as { distance: number }[]).sort((a, b) => a.distance - b.distance).slice(0, limit),
    })),
    errors,
  });
}
