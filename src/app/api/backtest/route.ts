import { z } from "zod";
import { db } from "@/db";
import { backtestRuns } from "@/db/schema";
import { completedOnly, getCandles, istNow } from "@/lib/candles";
import { compareWithIndex } from "@/engine/benchmark";
import { summarize } from "@/engine/execution";
import { getIndex } from "@/lib/indices";
import { MARKET_SYMBOL, resolveRun, runUniverse } from "@/lib/runner";
import { resolveUniverse, runSchema } from "@/lib/universe";

const bodySchema = runSchema.extend({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  save: z.boolean().default(true),
});

export const maxDuration = 300;

export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  const { index, sectors, from, save } = parsed.data;
  const to = parsed.data.to ?? istNow().date;
  if (from > to) return Response.json({ error: `"from" (${from}) is after "to" (${to})` }, { status: 400 });

  let run, universe;
  try {
    run = resolveRun(parsed.data);
    universe = await resolveUniverse(index, sectors);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }

  let res;
  try {
    res = await runUniverse(run, universe, from, to);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
  const trades = res.trades.sort((a, b) => a.entryDate.localeCompare(b.entryDate));
  const summary = summarize(trades);
  const bySymbol = Object.values(
    trades.reduce<Record<string, { symbol: string; trades: number; wins: number; pnl: number }>>((acc, t) => {
      const r = (acc[t.symbol] ??= { symbol: t.symbol, trades: 0, wins: 0, pnl: 0 });
      r.trades++;
      if (t.pnl > 0) r.wins++;
      r.pnl += t.pnl;
      return acc;
    }, {}),
  ).sort((a, b) => b.pnl - a.pnl);

  const filterCounts: Record<string, number> = {};
  for (const b of res.blocked) filterCounts[b.reason] = (filterCounts[b.reason] ?? 0) + 1;
  for (const s of res.skipped) filterCounts[s.reason] = (filterCounts[s.reason] ?? 0) + 1;

  // Benchmark: same capital in NIFTY 50 buy-and-hold over the same dates.
  let benchmark = null;
  try {
    const nifty = completedOnly(await getCandles(MARKET_SYMBOL, from));
    // Your account size when set; otherwise the actual peak value of open positions.
    const capital = run.exec.maxCapital > 0 ? run.exec.maxCapital : summary.capitalRequired;
    benchmark = compareWithIndex("NIFTY 50", nifty, trades, capital, from, to);
  } catch {
    /* benchmark is optional */
  }

  let runId: number | null = null;
  if (save && db) {
    const label = `${run.strategy.name} · ${getIndex(index)?.name ?? index}${sectors.length ? ` (${sectors.join(", ")})` : ""} · ${from} → ${to}`;
    const [row] = await db
      .insert(backtestRuns)
      .values({
        label,
        strategy: run.strategy.id,
        params: { index, sectors, from, to, params: run.params, exec: run.exec },
        summary: { ...summary, bySymbol, filterCounts, benchmark, scanned: universe.length },
        trades,
      })
      .returning({ id: backtestRuns.id });
    runId = row.id;
  }

  return Response.json({ runId, scanned: universe.length, summary, bySymbol, filterCounts, benchmark, trades, errors: res.errors });
}
