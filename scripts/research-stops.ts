/**
 * Research: which stop-loss rule (and 1:2 vs 1:3 target) is best?
 *
 * Pre-registered stop rules (fixed before any result; standard methods):
 *   S0  signal candle low − 1%            (the user's original rule, baseline)
 *   S1  signal candle low − 0.5 × ATR(14) (buffer scales with volatility)
 *   S2  signal candle low − 1 × ATR(14)
 *   S3  entry − 2 × ATR(14)               (classic volatility stop, ignores the candle)
 *   S4  lowest low of last 10 days − 1%   (below the recent swing low)
 * Targets: 1:2 and 1:3 (the user's requirement is ≥ 1:2).
 *
 * Position size is fixed at ₹1L per trade, so a wider stop loses more ₹ per loser. Therefore results
 * are judged in RUPEES (not R): P&L, max drawdown, and P&L ÷ drawdown with max 10 open (₹10L capital).
 *
 * Selection rule (fixed in advance): a rule replaces S0·1:2 only if, with max 10 open,
 * P&L ÷ drawdown is better in all 3 tests AND P&L is not lower in at least 2 of 3.
 * Tests: IS = NIFTY 200 2017-22 · OOS = NIFTY 200 2023-26 · HOLD = Smallcap 250 2017-26.
 *
 *   npx tsx scripts/research-stops.ts
 */
import postgres from "postgres";
import { applyMarketFilter, candidatesFor, EXEC_PARAMS, LEGACY_EXEC, marketOkDates, runPortfolio, type ExecParams, type Trade } from "../src/engine/execution";
import { sma } from "../src/engine/indicators";
import { defaultsOf } from "../src/engine/params";
import { LEGACY_STOP } from "../src/strategies/helpers";
import type { Candle, Signal } from "../src/engine/types";
import { breakout52w } from "../src/strategies/breakout-52w";
import { smaBounce } from "../src/strategies/sma-bounce";
import type { Strategy } from "../src/strategies/types";

const sql = postgres(process.env.DATABASE_URL ?? "postgres://swing:swing@localhost:5433/swing");
const E0 = { ...{ ...defaultsOf(EXEC_PARAMS), ...LEGACY_EXEC }, stockSma: 0 } as unknown as ExecParams;
type Sym = { sym: string; c: Candle[]; atr: (number | null)[] };

async function load(indexCode: string): Promise<Sym[]> {
  const syms = (await sql<{ symbol: string }[]>`select symbol from index_constituents where index_code = ${indexCode}`).map((r) => r.symbol);
  const rows = await sql<(Candle & { symbol: string })[]>`select symbol, date::text, open, high, low, close, volume from candles where symbol = any(${syms}) and date >= '2015-06-01' order by symbol, date`;
  const by = new Map<string, Candle[]>();
  for (const { symbol, ...c } of rows) (by.get(symbol) ?? by.set(symbol, []).get(symbol)!).push(c);
  return [...by].filter(([, c]) => c.length >= 300).map(([sym, c]) => {
    const tr = c.map((x, i) => (i ? Math.max(x.high - x.low, Math.abs(x.high - c[i - 1].close), Math.abs(x.low - c[i - 1].close)) : x.high - x.low));
    return { sym, c, atr: sma(tr, 14) };
  });
}

type StopRule = { id: string; label: string; stop: (s: Sym, sig: Signal) => number | null };
const STOPS: StopRule[] = [
  { id: "S0", label: "candle low − 1%", stop: (s, g) => s.c[g.index].low * 0.99 },
  { id: "S1", label: "candle low − 0.5 ATR", stop: (s, g) => (s.atr[g.index] == null ? null : s.c[g.index].low - 0.5 * s.atr[g.index]!) },
  { id: "S2", label: "candle low − 1 ATR", stop: (s, g) => (s.atr[g.index] == null ? null : s.c[g.index].low - s.atr[g.index]!) },
  { id: "S3", label: "entry − 2 ATR", stop: (s, g) => (s.atr[g.index] == null ? null : g.entry - 2 * s.atr[g.index]!) },
  { id: "S4", label: "10-day low − 1%", stop: (s, g) => Math.min(...s.c.slice(Math.max(0, g.index - 9), g.index + 1).map((x) => x.low)) * 0.99 },
];

function restop(s: Sym, sigs: (Signal | null)[], rule: StopRule, rr: number): (Signal | null)[] {
  return sigs.map((g) => {
    if (!g) return null;
    const sl = rule.stop(s, g);
    if (sl == null || sl >= g.entry || sl <= 0) return null;
    const risk = g.entry - sl;
    return { ...g, stopLoss: sl, target: g.entry + rr * risk, riskPct: (risk / g.entry) * 100 };
  });
}

function run(u: Sym[], strat: Strategy, rule: StopRule, rr: number, ok: Set<string>, from: string, to: string, cap: number) {
  const e = { ...E0, maxOpenPositions: cap };
  const p = { ...defaultsOf(strat.params), ...LEGACY_STOP }; // signal rules only; the stop is replaced by each tested rule
  const cands = u.flatMap((s) => candidatesFor(s.sym, s.c, restop(s, applyMarketFilter(strat.evaluate(s.c, p), ok, 50).signals, rule, rr), e, from, to));
  return runPortfolio(cands, e).trades.filter((t) => t.reason !== "open");
}

function st(t: Trade[]) {
  let eq = 0, peak = 0, dd = 0;
  for (const x of [...t].sort((a, b) => a.exitDate.localeCompare(b.exitDate))) { eq += x.pnl; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  const losers = t.filter((x) => x.pnl <= 0);
  return {
    n: t.length,
    win: t.length ? (t.filter((x) => x.pnl > 0).length / t.length) * 100 : 0,
    pnl: eq, dd, ratio: dd ? eq / dd : 0,
    avgLoss: losers.length ? losers.reduce((a, x) => a + x.pnl, 0) / losers.length : 0,
    risk: t.length ? t.reduce((a, x) => a + ((x.entry - x.stopLoss) / x.entry) * 100, 0) / t.length : 0,
    days: t.length ? t.reduce((a, x) => a + x.bars, 0) / t.length : 0,
  };
}

async function main() {
  const idx = await sql<{ date: string; close: number }[]>`select date::text, close from candles where symbol = '^NSEI' order by date`;
  const ok = marketOkDates(idx.map((r) => ({ ...r, open: r.close, high: r.close, low: r.close, volume: 0 })), 50);
  const n200 = await load("NIFTY200"), sc250 = await load("SMALLCAP250");
  const tests: [string, Sym[], string, string][] = [["IS", n200, "2017-01-01", "2022-12-31"], ["OOS", n200, "2023-01-01", "2026-12-31"], ["HOLD", sc250, "2017-01-01", "2026-12-31"]];
  const L = (v: number) => (v / 1e5).toFixed(1).padStart(6);

  for (const strat of [smaBounce, breakout52w]) {
    console.log(`\n████ ${strat.name} ████`);
    for (const cap of [10, 0]) {
      console.log(`\n── ${cap ? "max 10 open (₹10L capital) — DECIDING TABLE" : "no position limit (every signal, for reference)"} ──`);
      console.log(`${"stop · target".padEnd(28)}` + tests.map(([k]) => `${k.padEnd(44)}`).join("│ ") + (cap ? "verdict" : ""));
      console.log(`${"".padEnd(28)}` + tests.map(() => "trades  win% risk% avgLoss   P&L₹L  DD₹L P/DD ").join("│ "));
      let base: ReturnType<typeof st>[] = [];
      for (const rr of [2, 3]) for (const rule of STOPS) {
        const res = tests.map(([, u, from, to]) => st(run(u, strat, rule, rr, ok, from, to, cap)));
        if (rule.id === "S0" && rr === 2) base = res;
        const cells = res.map((s) => `${String(s.n).padStart(6)} ${s.win.toFixed(1).padStart(5)} ${s.risk.toFixed(1).padStart(5)} ${Math.round(s.avgLoss).toString().padStart(7)} ${L(s.pnl)} ${L(s.dd)} ${s.ratio.toFixed(2).padStart(5)} `).join("│ ");
        let verdict = "";
        if (cap && !(rule.id === "S0" && rr === 2)) {
          const better = res.filter((s, k) => s.ratio > base[k].ratio).length;
          const notLower = res.filter((s, k) => s.pnl >= base[k].pnl).length;
          verdict = `P/DD↑ ${better}/3 · P&L≥ ${notLower}/3 ${better === 3 && notLower >= 2 ? "✅" : ""}`;
        }
        console.log(`${`${rule.id} ${rule.label} · 1:${rr}`.padEnd(28)}${cells}${verdict}`);
      }
    }
  }
  await sql.end();
}
main();
