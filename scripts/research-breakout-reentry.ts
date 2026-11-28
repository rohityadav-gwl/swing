/**
 * Research: does the 52-week-high breakout need protection against repeated entries?
 *
 * Part 1 (diagnosis): classify every baseline trade by what happened in the same stock just before:
 *   first        no earlier trade in this stock in the last 20 trading days
 *   after loss   entered ≤ 20 trading days after a losing trade in the same stock
 *   after win    entered ≤ 20 trading days after a winning trade in the same stock
 * If re-entries are clearly worse trades, protection is justified.
 *
 * Part 2 (pre-registered protections, settings fixed before seeing results):
 *   fresh breakout, base 20 days (neighbours 10 / 40 shown for stability)
 *   cooldown 10 bars after a stop loss (engine)
 *   both
 * Tests: IS = NIFTY 200 2017-22 · OOS = NIFTY 200 2023-26 · HOLD = Smallcap 250 2017-26.
 * A protection is ACCEPTED if average R improves in all three tests (better trades),
 * and with a 10-position cap, P&L ÷ max drawdown is not worse in at least 2 of 3.
 *
 *   npx tsx scripts/research-breakout-reentry.ts
 */
import postgres from "postgres";
import { applyMarketFilter, candidatesFor, EXEC_PARAMS, LEGACY_EXEC, marketOkDates, runPortfolio, type ExecParams, type Trade } from "../src/engine/execution";
import { defaultsOf } from "../src/engine/params";
import { LEGACY_STOP } from "../src/strategies/helpers";
import type { Candle, Params } from "../src/engine/types";
import { breakout52w } from "../src/strategies/breakout-52w";

const sql = postgres(process.env.DATABASE_URL ?? "postgres://swing:swing@localhost:5433/swing");
const E0 = { ...{ ...defaultsOf(EXEC_PARAMS), ...LEGACY_EXEC }, stockSma: 0, maxOpenPositions: 0 } as unknown as ExecParams;
const P0 = { ...defaultsOf(breakout52w.params), ...LEGACY_STOP }; // original stop rule, as in the docs
type Sym = { sym: string; c: Candle[]; idx: Map<string, number> };

async function load(indexCode: string): Promise<Sym[]> {
  const syms = (await sql<{ symbol: string }[]>`select symbol from index_constituents where index_code = ${indexCode}`).map((r) => r.symbol);
  const rows = await sql<(Candle & { symbol: string })[]>`select symbol, date::text, open, high, low, close, volume from candles where symbol = any(${syms}) and date >= '2015-06-01' order by symbol, date`;
  const by = new Map<string, Candle[]>();
  for (const { symbol, ...c } of rows) (by.get(symbol) ?? by.set(symbol, []).get(symbol)!).push(c);
  return [...by].filter(([, c]) => c.length >= 300).map(([sym, c]) => ({ sym, c, idx: new Map(c.map((x, i) => [x.date, i])) }));
}

function run(u: Sym[], p: Params, e: ExecParams, ok: Set<string>, from: string, to: string) {
  const cands = u.flatMap(({ sym, c }) => candidatesFor(sym, c, applyMarketFilter(breakout52w.evaluate(c, p), ok, e.marketSma).signals, e, from, to));
  return runPortfolio(cands, e).trades.filter((t) => t.reason !== "open");
}

function st(t: Trade[]) {
  const n = t.length;
  let eq = 0, peak = 0, dd = 0;
  for (const x of [...t].sort((a, b) => a.exitDate.localeCompare(b.exitDate))) { eq += x.pnl; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  return { n, win: n ? (t.filter((x) => x.pnl > 0).length / n) * 100 : 0, avgR: n ? t.reduce((a, x) => a + x.r, 0) / n : 0, pnl: eq, dd };
}

async function main() {
  const idx = await sql<{ date: string; close: number }[]>`select date::text, close from candles where symbol = '^NSEI' order by date`;
  const ok = marketOkDates(idx.map((r) => ({ ...r, open: r.close, high: r.close, low: r.close, volume: 0 })), E0.marketSma);
  const n200 = await load("NIFTY200"), sc250 = await load("SMALLCAP250");
  const tests: [string, Sym[], string, string][] = [["IS", n200, "2017-01-01", "2022-12-31"], ["OOS", n200, "2023-01-01", "2026-12-31"], ["HOLD", sc250, "2017-01-01", "2026-12-31"]];

  // ── Part 1: diagnosis ──
  console.log("━━━ PART 1: are re-entries worse? (baseline, no protection) ━━━");
  console.log(`${"".padEnd(12)}` + tests.map(([k]) => `${k.padEnd(28)}`).join("│ "));
  console.log(`${"class".padEnd(12)}` + tests.map(() => "trades  share  win%   avgR   ").join("│ "));
  const classes = ["first", "after loss", "after win"] as const;
  const byClass = tests.map(([, u, from, to]) => {
    const trades = run(u, P0, E0, ok, from, to);
    const idxOf = new Map(u.map((s) => [s.sym, s.idx]));
    const bySym = new Map<string, Trade[]>();
    for (const t of [...trades].sort((a, b) => a.entryDate.localeCompare(b.entryDate))) (bySym.get(t.symbol) ?? bySym.set(t.symbol, []).get(t.symbol)!).push(t);
    const out: Record<(typeof classes)[number], Trade[]> = { first: [], "after loss": [], "after win": [] };
    for (const [sym, list] of bySym) list.forEach((t, k) => {
      const prev = list[k - 1];
      const ix = idxOf.get(sym)!;
      const gap = prev ? ix.get(t.entryDate)! - ix.get(prev.exitDate)! : Infinity;
      out[!prev || gap > 20 ? "first" : prev.pnl > 0 ? "after win" : "after loss"].push(t);
    });
    return { out, total: trades.length };
  });
  for (const cl of classes)
    console.log(`${cl.padEnd(12)}` + byClass.map(({ out, total }) => {
      const s = st(out[cl]);
      return `${String(s.n).padStart(6)} ${((s.n / total) * 100).toFixed(0).padStart(5)}% ${s.win.toFixed(1).padStart(5)} ${s.avgR.toFixed(3).padStart(6)}   `;
    }).join("│ "));

  // ── Part 2: protections ──
  const variants: [string, Partial<Params>, Partial<ExecParams>][] = [
    ["baseline (no protection)", {}, {}],
    ["fresh breakout: base 20d", { minBaseDays: 20 }, {}],
    ["   neighbour: base 10d", { minBaseDays: 10 }, {}],
    ["   neighbour: base 40d", { minBaseDays: 40 }, {}],
    ["cooldown 10 after SL", {}, { cooldownBars: 10 }],
    ["base 20d + cooldown 10", { minBaseDays: 20 }, { cooldownBars: 10 }],
  ];
  for (const cap of [0, 10]) {
    console.log(`\n━━━ PART 2: protections · ${cap ? `max ${cap} open (₹${cap}L capital)` : "no position limit"} ━━━`);
    console.log(`${"variant".padEnd(28)}` + tests.map(([k]) => `${k.padEnd(40)}`).join("│ "));
    console.log(`${"".padEnd(28)}` + tests.map(() => "trades  win%   avgR   P&L ₹L  DD ₹L P/DD ").join("│ "));
    const base = new Map<string, ReturnType<typeof st>>();
    for (const [name, pv, ev] of variants) {
      const res = tests.map(([k, u, from, to]) => [k, st(run(u, { ...P0, ...pv } as Params, { ...E0, ...ev, maxOpenPositions: cap }, ok, from, to))] as const);
      if (name.startsWith("baseline")) res.forEach(([k, s]) => base.set(k, s));
      const cells = res.map(([, s]) => `${String(s.n).padStart(6)} ${s.win.toFixed(1).padStart(5)} ${s.avgR.toFixed(3).padStart(6)} ${(s.pnl / 1e5).toFixed(1).padStart(7)} ${(s.dd / 1e5).toFixed(1).padStart(6)} ${(s.pnl / s.dd).toFixed(2).padStart(5)} `).join("│ ");
      let verdict = "";
      if (!name.startsWith("baseline") && !name.startsWith("   ")) {
        const better = res.filter(([k, s]) => s.avgR > base.get(k)!.avgR).length;
        verdict = `  avgR better in ${better}/3`;
        if (cap) verdict += ` · P/DD not worse in ${res.filter(([k, s]) => s.pnl / s.dd >= base.get(k)!.pnl / base.get(k)!.dd).length}/3`;
      }
      console.log(`${name.padEnd(28)}${cells}${verdict}`);
    }
  }
  await sql.end();
}
main();
