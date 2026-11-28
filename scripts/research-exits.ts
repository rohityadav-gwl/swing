/**
 * Research: can we capture more of the move after the 1:2 target is hit?
 *
 * All variants are identical until the target is reached, so the win rate cannot fall; the question is
 * whether letting part of the position run earns more than it gives back.
 *
 * Pre-registered exits (fixed before any result):
 *   E0  sell everything at 1:2 (current)
 *   E1  sell 50% at target, rest trails 3 ATR below the highest high   (neighbours: 2 ATR, 4 ATR)
 *   E2  sell 50% at target, rest exits on a close below EMA20          (neighbours: EMA10, EMA50)
 *   E3  keep 100% at target, lock +1R, trail 3 ATR
 *   E4  keep 100% at target, lock +1R, exit on a close below EMA20
 * App defaults otherwise (stop 1 ATR below the low, NIFTY > SMA50 filter, ₹1L per trade, 0.1% charges).
 *
 * Decision rule (fixed in advance): replace E0 only if, with max 10 open (₹10L), P&L is higher in all
 * 3 tests AND P&L ÷ drawdown is not worse in at least 2 of 3 — for BOTH strategies — and its neighbours agree.
 * Tests: IS = NIFTY 200 2017-22 · OOS = NIFTY 200 2023-26 · HOLD = Smallcap 250 2017-26.
 *
 *   npx tsx scripts/research-exits.ts
 */
import postgres from "postgres";
import { applyMarketFilter, candidatesFor, EXEC_PARAMS, LEGACY_EXEC, marketOkDates, runPortfolio, type ExecParams, type Trade } from "../src/engine/execution";
import { defaultsOf } from "../src/engine/params";
import type { Candle } from "../src/engine/types";
import { breakout52w } from "../src/strategies/breakout-52w";
import { smaBounce } from "../src/strategies/sma-bounce";
import type { Strategy } from "../src/strategies/types";

const sql = postgres(process.env.DATABASE_URL ?? "postgres://swing:swing@localhost:5433/swing");
const E0 = { ...defaultsOf(EXEC_PARAMS), ...LEGACY_EXEC } as unknown as ExecParams;
type Sym = { sym: string; c: Candle[] };

async function load(indexCode: string): Promise<Sym[]> {
  const syms = (await sql<{ symbol: string }[]>`select symbol from index_constituents where index_code = ${indexCode}`).map((r) => r.symbol);
  const rows = await sql<(Candle & { symbol: string })[]>`select symbol, date::text, open, high, low, close, volume from candles where symbol = any(${syms}) and date >= '2015-06-01' order by symbol, date`;
  const by = new Map<string, Candle[]>();
  for (const { symbol, ...c } of rows) (by.get(symbol) ?? by.set(symbol, []).get(symbol)!).push(c);
  return [...by].filter(([, c]) => c.length >= 300).map(([sym, c]) => ({ sym, c }));
}

const VARIANTS: [string, Partial<ExecParams>, boolean][] = [
  ["E0 sell all at 1:2 (current)", {}, true],
  ["E1 half + trail 3 ATR", { bookPct: 50, trailAtr: 3 }, true],
  ["   neighbour: trail 2 ATR", { bookPct: 50, trailAtr: 2 }, false],
  ["   neighbour: trail 4 ATR", { bookPct: 50, trailAtr: 4 }, false],
  ["E2 half + close < EMA20", { bookPct: 50, trailEma: 20 }, true],
  ["   neighbour: EMA10", { bookPct: 50, trailEma: 10 }, false],
  ["   neighbour: EMA50", { bookPct: 50, trailEma: 50 }, false],
  ["E3 all, lock 1R, trail 3 ATR", { bookPct: 0, lockR: 1, trailAtr: 3 }, true],
  ["E4 all, lock 1R, close < EMA20", { bookPct: 0, lockR: 1, trailEma: 20 }, true],
];

function st(t: Trade[]) {
  let eq = 0, peak = 0, dd = 0;
  for (const x of [...t].sort((a, b) => a.exitDate.localeCompare(b.exitDate))) { eq += x.pnl; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  const reached = t.filter((x) => ["target", "gap-target", "trail"].includes(x.reason));
  return {
    n: t.length,
    win: t.length ? (t.filter((x) => x.pnl > 0).length / t.length) * 100 : 0,
    pnl: eq, dd, ratio: dd ? eq / dd : 0,
    days: t.length ? t.reduce((a, x) => a + x.bars, 0) / t.length : 0,
    /** Average R of trades that reached the target (E0 ≈ 1.9R) */
    rWin: reached.length ? reached.reduce((a, x) => a + x.r, 0) / reached.length : 0,
  };
}

async function main() {
  const idx = await sql<{ date: string; close: number }[]>`select date::text, close from candles where symbol = '^NSEI' order by date`;
  const ok = marketOkDates(idx.map((r) => ({ ...r, open: r.close, high: r.close, low: r.close, volume: 0 })), 50);
  const n200 = await load("NIFTY200"), sc250 = await load("SMALLCAP250");
  const tests: [string, Sym[], string, string][] = [["IS", n200, "2017-01-01", "2022-12-31"], ["OOS", n200, "2023-01-01", "2026-12-31"], ["HOLD", sc250, "2017-01-01", "2026-12-31"]];
  const run = (strat: Strategy, e: ExecParams, u: Sym[], from: string, to: string) => {
    const p = defaultsOf(strat.params);
    const cands = u.flatMap(({ sym, c }) => candidatesFor(sym, c, applyMarketFilter(strat.evaluate(c, p), ok, 50).signals, e, from, to));
    return runPortfolio(cands, e).trades.filter((t) => t.reason !== "open");
  };
  const L = (v: number) => (v / 1e5).toFixed(1).padStart(6);

  for (const strat of [smaBounce, breakout52w]) {
    console.log(`\n████ ${strat.name} ████`);
    for (const cap of [10, 0]) {
      console.log(`\n── ${cap ? "max 10 open (₹10L) — DECIDING" : "no position limit (reference)"} ──`);
      console.log(`${"exit".padEnd(32)}` + tests.map(([k]) => k.padEnd(45)).join("│ ") + (cap ? "verdict" : ""));
      console.log(`${"".padEnd(32)}` + tests.map(() => "trades  win% days R@tgt  P&L₹L  DD₹L  P/DD  ").join("│ "));
      let base: ReturnType<typeof st>[] = [];
      for (const [name, ev, primary] of VARIANTS) {
        const e = { ...E0, ...ev, maxOpenPositions: cap };
        const res = tests.map(([, u, from, to]) => st(run(strat, e, u, from, to)));
        if (name.startsWith("E0")) base = res;
        const cells = res.map((s) => `${String(s.n).padStart(6)} ${s.win.toFixed(1).padStart(5)} ${s.days.toFixed(0).padStart(4)} ${s.rWin.toFixed(2).padStart(5)} ${L(s.pnl)} ${L(s.dd)} ${s.ratio.toFixed(2).padStart(5)}  `).join("│ ");
        let v = "";
        if (cap && !name.startsWith("E0")) {
          const up = res.filter((s, k) => s.pnl > base[k].pnl).length;
          const rr = res.filter((s, k) => s.ratio >= base[k].ratio).length;
          v = `P&L↑ ${up}/3 · P/DD≥ ${rr}/3${primary && up === 3 && rr >= 2 ? " ✅" : ""}`;
        }
        console.log(`${name.padEnd(32)}${cells}${v}`);
      }
    }
  }
  await sql.end();
}
main();
