/**
 * Research: how to protect the strategy from sideways markets / repeated entries.
 * Uses the app's real engine (strategy plugin + execution engine) on cached candles.
 *
 *   1. In the app, run a NIFTY 200 backtest from 2016 once (fills the candle cache).
 *   2. npx tsx scripts/research-protection.ts [strategyId]
 *
 * In-sample 2017-22 is used to choose; 2023-26 is out-of-sample confirmation.
 */
import postgres from "postgres";
import { applyMarketFilter, applyStockTrendFilter, candidatesFor, EXEC_PARAMS, LEGACY_EXEC, marketOkDates, runPortfolio, type ExecParams, type Trade } from "../src/engine/execution";
import { defaultsOf } from "../src/engine/params";
import { LEGACY_STOP } from "../src/strategies/helpers";
import type { Candle, Params } from "../src/engine/types";
import { getStrategy } from "../src/strategies";

const sql = postgres(process.env.DATABASE_URL ?? "postgres://swing:swing@localhost:5433/swing");
const strategy = getStrategy(process.argv[2] ?? "sma-bounce");
const PERIODS: [string, string, string][] = [["IS 2017-22", "2017-01-01", "2022-12-31"], ["OOS 2023-26", "2023-01-01", "2026-12-31"]];

async function niftyCandles(): Promise<Candle[]> {
  const r = await fetch("https://query2.finance.yahoo.com/v8/finance/chart/%5ENSEI?period1=1420070400&period2=1900000000&interval=1d", { headers: { "User-Agent": "Mozilla/5.0" } });
  const j = (await r.json()).chart.result[0];
  const q = j.indicators.quote[0];
  const out: Candle[] = [];
  j.timestamp.forEach((t: number, i: number) => {
    if (q.close[i] != null) out.push({ date: new Date((t + j.meta.gmtoffset) * 1000).toISOString().slice(0, 10), open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] ?? 0 });
  });
  return out;
}

function stats(trades: Trade[]) {
  const n = trades.length;
  const totalR = trades.reduce((a, t) => a + t.r, 0);
  let eq = 0, peak = 0, dd = 0;
  for (const t of [...trades].sort((a, b) => a.exitDate.localeCompare(b.exitDate))) { eq += t.pnl; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  return { n, win: (trades.filter((t) => t.pnl > 0).length / n) * 100, avgR: totalR / n, pnl: eq, dd };
}

async function main() {
  const rows = await sql<(Candle & { symbol: string })[]>`select symbol, date::text, open, high, low, close, volume from candles where date >= '2016-01-01' and symbol not like '^%' order by symbol, date`;
  const data = new Map<string, Candle[]>();
  for (const { symbol, ...c } of rows) (data.get(symbol) ?? data.set(symbol, []).get(symbol)!).push(c);
  const symbols = [...data.keys()].filter((s) => data.get(s)![0].date <= "2017-06-01");
  const nifty = await niftyCandles();
  console.log(`${strategy.name}: ${symbols.length} stocks with data since 2017 (current NIFTY 200 members → some survivorship bias)\n`);

  const P0: Params = { ...defaultsOf(strategy.params), ...LEGACY_STOP }; // original stop rule, as in the docs
  const E0 = { ...{ ...defaultsOf(EXEC_PARAMS), ...LEGACY_EXEC }, marketSma: 0, stockSma: 0, cooldownBars: 0, maxOpenPositions: 0 } as unknown as ExecParams;

  const variants: [string, Partial<Params>, Partial<ExecParams>][] = [
    ["baseline (no protection)", {}, {}],
    ["cooldown 10 after SL", {}, { cooldownBars: 10 }],
    ["fresh-pullback reset 3%", { resetPct: 3 }, {}],
    ["SMA slope ≥ 1%/20", { minSlopePct: 1 }, {}],
    ["chop ≤ 4 crosses/20", { chopLookback: 20, maxCrosses: 4 }, {}],
    ["NIFTY > SMA20", {}, { marketSma: 20 }],
    ["NIFTY > SMA50", {}, { marketSma: 50 }],
    ["NIFTY > SMA100", {}, { marketSma: 100 }],
    ["stock > SMA200", {}, { stockSma: 200 }],
    ["NIFTY > SMA50 + stock > SMA200", {}, { marketSma: 50, stockSma: 200 }],
    ["NIFTY > SMA50 + cooldown 10", {}, { marketSma: 50, cooldownBars: 10 }],
    ["NIFTY > SMA50 + reset 3%", { resetPct: 3 }, { marketSma: 50 }],
  ];

  for (const maxOpen of [0, 10]) {
    for (const [label, from, to] of PERIODS) {
      console.log(`=== ${label} · ${maxOpen ? `max ${maxOpen} open positions (₹${maxOpen}L capital)` : "no position limit"} ===`);
      console.log(`${"variant".padEnd(30)}${"trades".padStart(7)}${"win%".padStart(7)}${"avgR".padStart(7)}${"P&L ₹".padStart(11)}${"maxDD ₹".padStart(11)}${"P&L/DD".padStart(8)}`);
      for (const [name, pv, ev] of variants) {
        const p = { ...P0, ...pv } as Params;
        const e = { ...E0, ...ev, maxOpenPositions: maxOpen };
        const ok = e.marketSma > 0 ? marketOkDates(nifty, e.marketSma) : null;
        const cands = symbols.flatMap((s) => {
          const c = data.get(s)!;
          const evl = applyMarketFilter(applyStockTrendFilter(strategy.evaluate(c, p), c, e.stockSma), ok, e.marketSma);
          return candidatesFor(s, c, evl.signals, e, from, to);
        });
        const trades = runPortfolio(cands, e).trades.filter((t) => t.reason !== "open");
        const s = stats(trades);
        console.log(`${name.padEnd(30)}${String(s.n).padStart(7)}${s.win.toFixed(1).padStart(7)}${s.avgR.toFixed(3).padStart(7)}${s.pnl.toFixed(0).padStart(11)}${s.dd.toFixed(0).padStart(11)}${(s.pnl / s.dd).toFixed(2).padStart(8)}`);
      }
      console.log();
    }
  }
  await sql.end();
}
main();
