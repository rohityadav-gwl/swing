/**
 * Research: is there a strategy with win rate ≥ 50% AND reward:risk ≥ 1:2?
 *
 * Pre-registered (rules and settings fixed before any result was seen, textbook defaults):
 *   sma-bounce      current strategy (rising SMA50 support bounce)
 *   breakout-52w    close above prior 252-day high, volume ≥ 1.5× 50-day avg, green candle
 *   rsi2-pullback   close > SMA200, RSI(2) < 10 (Connors)
 *   inside-bar      uptrend (close > SMA50 > SMA200), inside day, close above mother-bar high
 *   ema20-pullback  EMA20 > SMA50 > SMA200, low touches EMA20, green close above it
 * All: entry at signal close, SL 1% below the setup's low, NIFTY 50 > SMA50 market filter (app default),
 * one position per stock, 0.1% charges. Same engine as the app.
 *
 * Tests: IS = NIFTY 200 2017-22 · OOS = NIFTY 200 2023-26 · HOLD = Smallcap 250 2017-26 (no overlap).
 * "Robust" = average R > 0 in all three tests AND positive in ≥ 7 of 10 years (NIFTY 200).
 * Goal check = win% ≥ 50 AND realised payoff (avg win / avg loss) ≥ 2 in all three tests.
 *
 *   npx tsx scripts/research-strategies.ts
 */
import postgres from "postgres";
import { applyMarketFilter, candidatesFor, EXEC_PARAMS, LEGACY_EXEC, marketOkDates, runPortfolio, type ExecParams, type Trade } from "../src/engine/execution";
import { defaultsOf } from "../src/engine/params";
import { LEGACY_STOP } from "../src/strategies/helpers";
import type { Candle, Params } from "../src/engine/types";
import { breakout52w } from "../src/strategies/breakout-52w";
import { ema20Pullback } from "../src/strategies/candidates/ema20-pullback";
import { insideBar } from "../src/strategies/candidates/inside-bar";
import { rsi2Pullback } from "../src/strategies/candidates/rsi2-pullback";
import { smaBounce } from "../src/strategies/sma-bounce";
import type { Strategy } from "../src/strategies/types";

const sql = postgres(process.env.DATABASE_URL ?? "postgres://swing:swing@localhost:5433/swing");
const E0 = { ...{ ...defaultsOf(EXEC_PARAMS), ...LEGACY_EXEC }, stockSma: 0, maxOpenPositions: 0 } as unknown as ExecParams;
const CANDIDATES: Strategy[] = [smaBounce, breakout52w, rsi2Pullback, insideBar, ema20Pullback];
const YEARS = ["2017", "2018", "2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026"];

type Sym = { sym: string; c: Candle[] };
async function load(indexCode: string): Promise<Sym[]> {
  const syms = (await sql<{ symbol: string }[]>`select symbol from index_constituents where index_code = ${indexCode}`).map((r) => r.symbol);
  const rows = await sql<(Candle & { symbol: string })[]>`
    select symbol, date::text, open, high, low, close, volume from candles where symbol = any(${syms}) and date >= '2015-06-01' order by symbol, date`;
  const by = new Map<string, Candle[]>();
  for (const { symbol, ...c } of rows) (by.get(symbol) ?? by.set(symbol, []).get(symbol)!).push(c);
  return [...by].filter(([, c]) => c.length >= 300).map(([sym, c]) => ({ sym, c }));
}

function run(u: Sym[], s: Strategy, p: Params, e: ExecParams, ok: Set<string> | null, from: string, to: string) {
  const cands = u.flatMap(({ sym, c }) => candidatesFor(sym, c, applyMarketFilter(s.evaluate(c, p), ok, e.marketSma).signals, e, from, to));
  return runPortfolio(cands, e).trades.filter((t) => t.reason !== "open");
}

function st(t: Trade[]) {
  const w = t.filter((x) => x.pnl > 0), l = t.filter((x) => x.pnl <= 0);
  const avgW = w.length ? w.reduce((a, x) => a + x.r, 0) / w.length : 0;
  const avgL = l.length ? -l.reduce((a, x) => a + x.r, 0) / l.length : 0;
  return {
    n: t.length,
    win: t.length ? (w.length / t.length) * 100 : 0,
    avgR: t.length ? t.reduce((a, x) => a + x.r, 0) / t.length : 0,
    payoff: avgL ? avgW / avgL : 0,
    pnl: t.reduce((a, x) => a + x.pnl, 0),
    hold: t.length ? t.reduce((a, x) => a + x.bars, 0) / t.length : 0,
  };
}

async function main() {
  const idx = await sql<{ date: string; close: number }[]>`select date::text, close from candles where symbol = '^NSEI' order by date`;
  const ok = marketOkDates(idx.map((r) => ({ ...r, open: r.close, high: r.close, low: r.close, volume: 0 })), E0.marketSma);
  const n200 = await load("NIFTY200"), sc250 = await load("SMALLCAP250");
  console.log(`NIFTY 200: ${n200.length} stocks · Smallcap 250 holdout: ${sc250.length} stocks\n`);

  const variants: [string, Partial<Params>, Partial<ExecParams>][] = [
    ["1:2", { rr: 2 }, {}],
    ["1:3", { rr: 3 }, {}],
    ["1:2 + exit after 10 days", { rr: 2 }, { maxHoldDays: 10 }],
  ];

  const pad = (v: string | number, n: number) => String(v).padStart(n);
  console.log(`${"strategy · exit".padEnd(44)}│ ${"IS N200 2017-22".padEnd(30)}│ ${"OOS N200 2023-26".padEnd(30)}│ ${"HOLD SC250 2017-26".padEnd(30)}│ yrs+  days`);
  console.log(`${"".padEnd(44)}│` + "  trades  win%   avgR payoff │".repeat(3));
  const summary: string[] = [];
  for (const s of CANDIDATES) {
    for (const [vname, pv, ev] of variants) {
      const p = { ...defaultsOf(s.params), ...LEGACY_STOP, ...pv } as Params; // original stop rule, as in the docs
      const e = { ...E0, ...ev };
      const r = {
        IS: st(run(n200, s, p, e, ok, "2017-01-01", "2022-12-31")),
        OOS: st(run(n200, s, p, e, ok, "2023-01-01", "2026-12-31")),
        HOLD: st(run(sc250, s, p, e, ok, "2017-01-01", "2026-12-31")),
      };
      const all = run(n200, s, p, e, ok, "2017-01-01", "2026-12-31");
      const yrsPos = YEARS.filter((y) => st(all.filter((t) => t.exitDate.startsWith(y))).avgR > 0).length;
      const cells = (["IS", "OOS", "HOLD"] as const).map((k) => `${pad(r[k].n, 7)} ${pad(r[k].win.toFixed(1), 5)} ${pad(r[k].avgR.toFixed(3), 6)} ${pad(r[k].payoff.toFixed(2), 6)} │`).join("");
      console.log(`${`${s.id} · ${vname}`.padEnd(44)}│${cells} ${pad(yrsPos, 3)}/10 ${pad(st(all).hold.toFixed(1), 5)}`);
      const robust = (["IS", "OOS", "HOLD"] as const).every((k) => r[k].avgR > 0) && yrsPos >= 7;
      const goal = (["IS", "OOS", "HOLD"] as const).every((k) => r[k].win >= 50 && r[k].payoff >= 2);
      summary.push(`${`${s.id} · ${vname}`.padEnd(44)} robust: ${robust ? "YES" : "no "}  goal (≥50% & ≥1:2): ${goal ? "YES" : "no"}  min win ${Math.min(r.IS.win, r.OOS.win, r.HOLD.win).toFixed(1)}%  min avgR ${Math.min(r.IS.avgR, r.OOS.avgR, r.HOLD.avgR).toFixed(3)}`);
    }
  }
  console.log("\n━━━ SUMMARY ━━━");
  summary.forEach((l) => console.log(l));
  await sql.end();
}
main();
