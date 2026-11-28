/**
 * Research: how often is a MONTH / YEAR profitable (not a trade)?
 * Compares each robust strategy alone and both together (₹1L per trade, no position cap, app defaults).
 *   npx tsx scripts/research-consistency.ts
 */
import postgres from "postgres";
import { applyMarketFilter, candidatesFor, EXEC_PARAMS, LEGACY_EXEC, marketOkDates, runPortfolio, type ExecParams, type Trade } from "../src/engine/execution";
import { defaultsOf } from "../src/engine/params";
import { LEGACY_STOP } from "../src/strategies/helpers";
import type { Candle } from "../src/engine/types";
import { breakout52w } from "../src/strategies/breakout-52w";
import { smaBounce } from "../src/strategies/sma-bounce";
import type { Strategy } from "../src/strategies/types";

const sql = postgres(process.env.DATABASE_URL ?? "postgres://swing:swing@localhost:5433/swing");
const E = { ...{ ...defaultsOf(EXEC_PARAMS), ...LEGACY_EXEC }, stockSma: 0, maxOpenPositions: 0 } as unknown as ExecParams;

async function main() {
  const idx = await sql<{ date: string; close: number }[]>`select date::text, close from candles where symbol = '^NSEI' order by date`;
  const ok = marketOkDates(idx.map((r) => ({ ...r, open: r.close, high: r.close, low: r.close, volume: 0 })), E.marketSma);
  for (const universe of ["NIFTY200", "SMALLCAP250"]) {
    const syms = (await sql<{ symbol: string }[]>`select symbol from index_constituents where index_code = ${universe}`).map((r) => r.symbol);
    const rows = await sql<(Candle & { symbol: string })[]>`select symbol, date::text, open, high, low, close, volume from candles where symbol = any(${syms}) and date >= '2015-06-01' order by symbol, date`;
    const by = new Map<string, Candle[]>();
    for (const { symbol, ...c } of rows) (by.get(symbol) ?? by.set(symbol, []).get(symbol)!).push(c);
    const u = [...by].filter(([, c]) => c.length >= 300);
    const tradesOf = (s: Strategy) =>
      runPortfolio(u.flatMap(([sym, c]) => candidatesFor(sym, c, applyMarketFilter(s.evaluate(c, { ...defaultsOf(s.params), ...LEGACY_STOP }), ok, 50).signals, E, "2017-01-01", "2026-12-31")), E)
        .trades.filter((t) => t.reason !== "open");
    const a = tradesOf(smaBounce), b = tradesOf(breakout52w);
    console.log(`\n=== ${universe} 2017-2026, ₹1L per trade ===`);
    for (const [name, t] of [["SMA bounce", a], ["52w breakout", b], ["Both together", [...a, ...b]]] as [string, Trade[]][]) {
      const sumBy = (k: (t: Trade) => string) => {
        const m = new Map<string, number>();
        for (const x of t) m.set(k(x), (m.get(k(x)) ?? 0) + x.pnl);
        return [...m.values()];
      };
      const months = sumBy((x) => x.exitDate.slice(0, 7)), years = sumBy((x) => x.exitDate.slice(0, 4));
      const pos = (v: number[]) => `${v.filter((x) => x > 0).length}/${v.length} (${((v.filter((x) => x > 0).length / v.length) * 100).toFixed(0)}%)`;
      console.log(`${name.padEnd(14)} trades ${String(t.length).padStart(5)} · win ${((t.filter((x) => x.pnl > 0).length / t.length) * 100).toFixed(1)}% · P&L ₹${(t.reduce((s, x) => s + x.pnl, 0) / 1e5).toFixed(1)}L · profitable months ${pos(months)} · profitable years ${pos(years)}`);
    }
  }
  await sql.end();
}
main();
